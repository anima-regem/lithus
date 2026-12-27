package com.lithus.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.annotation.MainThread
import androidx.core.content.ContextCompat
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.net.Proxy
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLPeerUnverifiedException
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit

enum class ConnectionState { DISCONNECTED, CONNECTING, CONNECTED, RETRYING, REJECTED }

data class Forwarded(val appName: String, val at: Long)

@MainThread
object LithusRelayClient {
    private data class Target(val pairing: PairingInfo, val deviceName: String, val deviceId: String)

    private const val REPLY_TIMEOUT_MS = 10_000L
    private const val MIN_ALARM_MS = 60_000L
    private const val MAX_RETRY_MS = 15 * 60_000L
    private const val WAKE_LOCK_MS = 20_000L
    private const val MAX_PENDING_BYTES = 2 * 1024 * 1024L
    private val handler = Handler(Looper.getMainLooper())
    private val client = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).connectTimeout(5, TimeUnit.SECONDS).build()
    private val listeners = mutableSetOf<(ConnectionState) -> Unit>()
    private val replies = mutableMapOf<String, (String) -> Unit>()
    var inbox: ((JSONObject) -> Unit)? = null
    var lastForwarded: Forwarded? = null
        private set
    var onForwarded: (() -> Unit)? = null
    private var target: Target? = null
    private var socket: WebSocket? = null
    private var state = ConnectionState.DISCONNECTED
    private var retryDelay = 1000L
    private var awaitingPong = false
    private var inFlight: String? = null
    private var lastAttempt = 0L
    private var proofSent = false
    private var sent = 0L
    private var received = 0L
    var commandHandler: ((RemoteCommand) -> CommandResult)? = null

    private var appContext: Context? = null
    private var verified: (() -> Unit)? = null
    private var outbox: Outbox? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private val reconnect = Runnable { if (socket == null) open() }
    private val expectReply = Runnable {
        // The connection went stale while idle: replace it at once and resend.
        if (socket != null) {
            clearSocket()
            open()
        }
    }
    private val expectAuth = Runnable { socket?.let { fail(it) } }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            handler.post {
                if (state == ConnectionState.CONNECTED) probe() else retryNow()
            }
        }
    }

    // The phone is awake anyway, so this is when a connection that died during sleep is replaced.
    private val screenOnReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = probe()
    }

    fun addListener(listener: (ConnectionState) -> Unit) {
        listeners.add(listener)
        listener(state)
    }

    fun removeListener(listener: (ConnectionState) -> Unit) {
        listeners.remove(listener)
    }

    fun refresh(context: Context, config: LithusConfig) {
        attach(context.applicationContext)
        val pairing = config.pairing
        val next = if (config.connectionRequested && pairing != null) Target(pairing, config.deviceName, config.deviceId) else null
        if (next == null) clearPending()
        if (next == target) return
        target = next
        retryDelay = 1000L
        handler.removeCallbacks(reconnect)
        cancelAlarm()
        clearSocket()
        if (next == null) {
            releaseWakeLock()
            updateState(ConnectionState.DISCONNECTED)
        } else {
            open()
        }
    }

    /** Connects now if a retry is pending. */
    fun retryNow() {
        if (state == ConnectionState.RETRYING && socket == null) {
            handler.removeCallbacks(reconnect)
            open()
        }
    }

    /** Checks an idle connection once; there is no periodic keepalive. */
    fun probe() {
        if (state != ConnectionState.CONNECTED) return retryNow()
        if (inFlight != null || awaitingPong) return
        if (sendEncrypted(JSONObject().put("type", "ping"))) {
            awaitingPong = true
            holdWakeLock()
            handler.postDelayed(expectReply, REPLY_TIMEOUT_MS)
        }
    }

    fun clearPending() {
        outbox?.clear()
        cancelAlarm()
    }

    /** Runs [action] once the Mac has answered, so nothing large goes into a dead connection. */
    fun whenVerified(action: () -> Unit) {
        verified = action
        probe()
    }

    private fun runVerified() {
        val action = verified ?: return
        verified = null
        action()
    }

    fun send(message: JSONObject): Boolean {
        val current = socket ?: return false
        if (state != ConnectionState.CONNECTED || current.queueSize() >= MAX_PENDING_BYTES) return false
        return sendEncrypted(message)
    }

    fun expectReplies(id: String, onReply: (String) -> Unit) {
        replies[id] = onReply
    }

    fun forgetReplies(id: String) {
        replies.remove(id)
    }

    /** [source] identifies the posted notification, so only its reposts are collapsed. */
    fun sendNotification(
        appName: String, packageName: String, title: String, text: String, timestamp: Long, source: String,
        replyId: String? = null, callId: String? = null,
    ) {
        val queue = outbox ?: return
        queue.add(
            appName.take(200), packageName.take(255), title.take(256), text.take(1500), timestamp,
            System.currentTimeMillis(), source, replyId, callId,
        )
        holdWakeLock()
        // A ringing call cannot wait for the next retry.
        val due = callId != null || SystemClock.elapsedRealtime() - lastAttempt >= MIN_ALARM_MS
        when {
            state == ConnectionState.CONNECTED -> flush()
            state == ConnectionState.RETRYING && due -> retryNow()
            state == ConnectionState.RETRYING -> {
                scheduleAlarm()
                releaseWakeLock()
            }
            state == ConnectionState.CONNECTING -> Unit
            else -> releaseWakeLock()
        }
    }

    fun sendClosed(id: String) {
        outbox?.forget(id)
        sendEncrypted(JSONObject().put("type", "closed").put("id", id))
    }

    private fun execute(message: JSONObject) {
        val command = RemoteCommand.parse(message) ?: return
        val result = runCatching { commandHandler?.invoke(command) }.getOrNull() ?: CommandResult.FAILED
        sendEncrypted(result.toMessage(command.requestId))
    }

    fun sendTestNotification(type: String): Boolean {
        val (title, text) = when (type) {
            "otp" -> "Test OTP" to "Your verification code is 482716."
            "missed_call" -> "Test Missed Call" to "Missed call from Lithus."
            else -> return false
        }
        if (state != ConnectionState.CONNECTED) return false
        val now = System.currentTimeMillis()
        sendNotification("Lithus Test", "lithus.test", title, text, now, "test|$now")
        return true
    }

    private fun attach(context: Context) {
        if (appContext != null) return
        appContext = context
        val preferences = context.getSharedPreferences("lithus_outbox", Context.MODE_PRIVATE)
        outbox = Outbox(preferences.getString("pending", null)) {
            preferences.edit().putString("pending", it).apply()
        }
        wakeLock = context.getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "lithus:relay")
            .apply { setReferenceCounted(false) }
        context.getSystemService(ConnectivityManager::class.java).registerNetworkCallback(
            NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(),
            networkCallback,
        )
        ContextCompat.registerReceiver(
            context, screenOnReceiver, IntentFilter(Intent.ACTION_SCREEN_ON), ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }

    private fun flush() {
        if (state != ConnectionState.CONNECTED || inFlight != null) return
        val entry = outbox?.first
        if (entry == null) {
            cancelAlarm()
            if (!awaitingPong) releaseWakeLock()
            return
        }
        val payload = JSONObject()
            .put("appName", entry.appName)
            .put("packageName", entry.packageName)
            .put("title", entry.title)
            .put("text", entry.text)
            .put("timestamp", entry.timestamp)
            .put("replyId", entry.replyId)
            .put("callId", entry.callId)
        val message = JSONObject().put("type", "notification").put("id", entry.id)
            .put("ageMs", (System.currentTimeMillis() - entry.queuedAt).coerceAtLeast(0))
            .put("payload", payload)
        holdWakeLock()
        inFlight = entry.id
        handler.removeCallbacks(expectReply)
        handler.postDelayed(expectReply, REPLY_TIMEOUT_MS)
        sendEncrypted(message)
    }

    private fun receive(message: JSONObject) {
        val type = message.getString("type")
        val id = message.optString("id")
        when {
            type == "pong" -> {
                if (!awaitingPong) return
                awaitingPong = false
                runVerified()
            }
            // An "error" reply means the Mac will never accept this entry, so it is dropped too.
            (type == "ack" || type == "error") && id == inFlight -> {
                if (message.optBoolean("needIcon")) outbox?.first?.takeIf { it.id == id }?.let { sendIcon(it.packageName) }
                if (type == "ack") {
                    outbox?.first?.takeIf { it.id == id }?.let {
                        lastForwarded = Forwarded(it.appName, System.currentTimeMillis())
                        onForwarded?.invoke()
                    }
                }
                outbox?.remove(id)
                inFlight = null
                runVerified()
            }
            type == "ack" || type == "done" || type == "failed" -> {
                replies[id]?.invoke(type)
                return
            }
            else -> {
                inbox?.invoke(message)
                execute(message)
                return
            }
        }
        if (inFlight == null) {
            handler.removeCallbacks(expectReply)
            flush()
        }
    }

    private fun sendIcon(packageName: String) {
        val context = appContext ?: return
        // Icons are optional; the Mac shows a fallback without one.
        runCatching {
            val icon = AppIconEncoder.encode(context.packageManager.getApplicationIcon(packageName)) ?: return
            send(
                JSONObject().put("type", "app_icon").put("packageName", packageName)
                    .put("mime", "image/png").put("data", icon),
            )
        }
    }

    private fun open() {
        val (pairing, name, deviceId) = target ?: return
        lastAttempt = SystemClock.elapsedRealtime()
        if (outbox?.first != null) holdWakeLock()
        val trust = PinnedMacTrust(pairing.pin)
        val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
        val pinned = client.newBuilder()
            .sslSocketFactory(tls.socketFactory, trust)
            .hostnameVerifier { _, session ->
                runCatching { trust.verify(session.peerCertificates.first() as X509Certificate) }.isSuccess
            }
            .build()
        val endpoint = HttpUrl.Builder()
            .scheme("https")
            .host(pairing.host)
            .port(pairing.port)
            .addPathSegments("ws/device")
            .addQueryParameter("deviceName", name)
            .build()
        val request = Request.Builder().url(endpoint).build()
        updateState(ConnectionState.CONNECTING)
        socket = pinned.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                handler.post {
                    if (webSocket !== socket) return@post
                    handler.postDelayed(expectAuth, 12_000L)
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                handler.post {
                    if (webSocket !== socket) return@post
                    try {
                        val message = JSONObject(text)
                        val key = LithusCrypto.pairingBytes(pairing.key)
                        when (message.getString("type")) {
                            "challenge" -> {
                                require(state == ConnectionState.CONNECTING && !proofSent)
                                val proof = LithusCrypto.proof(key, message.getString("nonce"))
                                proofSent = true
                                check(webSocket.send(JSONObject().put("type", "auth").put("proof", proof).toString()))
                            }
                            "auth_ok" -> {
                                require(state == ConnectionState.CONNECTING && proofSent)
                                handler.removeCallbacks(expectAuth)
                                retryDelay = 1000L
                                updateState(ConnectionState.CONNECTED)
                                sendEncrypted(JSONObject().put("type", "hello").put("deviceId", deviceId))
                                flush()
                            }
                            "enc" -> {
                                require(state == ConnectionState.CONNECTED)
                                val seq = message.get("seq")
                                require(seq is Number && seq !is Double && seq.toLong() in (received + 1)..9_007_199_254_740_991L)
                                val box = LithusCrypto.Box(message.getString("iv"), message.getString("ct"))
                                val plaintext = JSONObject(LithusCrypto.open(key, box, seq.toString()))
                                received = seq.toLong()
                                receive(plaintext)
                            }
                            else -> throw IllegalArgumentException("Invalid server frame")
                        }
                    } catch (_: Exception) {
                        fail(webSocket, rejected = true)
                    }
                }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                val refused = code == 4003 || (code == 4001 && reason != "Authentication timed out")
                handler.post { fail(webSocket, rejected = refused) }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                // Only a certificate mismatch is final; dropped Wi-Fi also surfaces as an SSLException.
                val untrusted = t is SSLPeerUnverifiedException ||
                    generateSequence(t) { it.cause }.any { it is CertificateException }
                handler.post { fail(webSocket, rejected = response?.code == 401 || untrusted) }
            }
        })
    }

    private fun sendEncrypted(plaintext: JSONObject): Boolean {
        val current = socket ?: return false
        val key = target?.pairing?.key ?: return false
        if (state != ConnectionState.CONNECTED) return false
        val seq = ++sent
        val box = LithusCrypto.seal(LithusCrypto.pairingBytes(key), plaintext.toString(), seq.toString())
        return current.send(JSONObject().put("type", "enc").put("seq", seq).put("iv", box.iv).put("ct", box.ct).toString())
    }

    private fun fail(source: WebSocket, rejected: Boolean = false) {
        if (source !== socket) return
        clearSocket()
        if (rejected) {
            cancelAlarm()
            updateState(ConnectionState.REJECTED)
        } else if (target != null) {
            updateState(ConnectionState.RETRYING)
            // Handler time stops while the phone sleeps, so idle retries never wake it.
            handler.removeCallbacks(reconnect)
            handler.postDelayed(reconnect, retryDelay)
            if (outbox?.first != null) scheduleAlarm()
            retryDelay = (retryDelay * 2).coerceAtMost(MAX_RETRY_MS)
        }
        releaseWakeLock()
    }

    private fun clearSocket() {
        handler.removeCallbacks(expectReply)
        handler.removeCallbacks(expectAuth)
        awaitingPong = false
        inFlight = null
        proofSent = false
        sent = 0
        received = 0
        val previous = socket
        socket = null
        previous?.cancel()
        replies.values.toList().forEach { it("failed") }
        replies.clear()
    }

    private fun alarmIntent(context: Context) = PendingIntent.getBroadcast(
        context, 0, Intent(context, RetryReceiver::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun scheduleAlarm() {
        val context = appContext ?: return
        context.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(
            AlarmManager.ELAPSED_REALTIME_WAKEUP,
            SystemClock.elapsedRealtime() + retryDelay.coerceAtLeast(MIN_ALARM_MS),
            alarmIntent(context),
        )
    }

    private fun cancelAlarm() {
        val context = appContext ?: return
        context.getSystemService(AlarmManager::class.java).cancel(alarmIntent(context))
    }

    private fun holdWakeLock() {
        wakeLock?.acquire(WAKE_LOCK_MS)
    }

    private fun releaseWakeLock() {
        wakeLock?.takeIf { it.isHeld }?.release()
    }

    private fun updateState(next: ConnectionState) {
        if (next == state) return
        state = next
        listeners.toList().forEach { it(next) }
    }
}
