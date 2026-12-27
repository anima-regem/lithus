package com.lithus.app

import android.os.Handler
import android.os.Looper
import androidx.annotation.MainThread
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.net.Proxy
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import java.security.cert.X509Certificate

enum class ConnectionState { DISCONNECTED, CONNECTING, CONNECTED, RETRYING, REJECTED }

@MainThread
object LithusRelayClient {
    private data class Target(val pairing: PairingInfo, val deviceName: String, val deviceId: String)

    private const val KEEPALIVE_MS = 20_000L
    private const val PONG_TIMEOUT_MS = 10_000L
    private const val MAX_RETRY_MS = 30_000L
    private const val MAX_PENDING_BYTES = 2 * 1024 * 1024L
    private val handler = Handler(Looper.getMainLooper())
    private val client = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).build()
    private val listeners = mutableSetOf<(ConnectionState) -> Unit>()
    private val sentIcons = mutableSetOf<String>()
    private val replies = mutableMapOf<String, (String) -> Unit>()
    var inbox: ((JSONObject) -> Unit)? = null
    private var target: Target? = null
    private var socket: WebSocket? = null
    private var state = ConnectionState.DISCONNECTED
    private var retryDelay = 1000L
    private var awaitingPong = false
    private var proofSent = false
    private var sent = 0L
    private var received = 0L
    var commandHandler: ((RemoteCommand) -> CommandResult)? = null

    private val reconnect = Runnable { open() }
    private val expectPong = Runnable { socket?.let { fail(it) } }
    private val expectAuth = Runnable { socket?.let { fail(it, rejected = true) } }
    private val ping = Runnable {
        val current = socket
        if (state == ConnectionState.CONNECTED && current != null) {
            if (sendEncrypted(JSONObject().put("type", "ping"))) {
                awaitingPong = true
                handler.postDelayed(expectPong, PONG_TIMEOUT_MS)
            } else {
                fail(current)
            }
        }
    }

    fun addListener(listener: (ConnectionState) -> Unit) {
        listeners.add(listener)
        listener(state)
    }

    fun removeListener(listener: (ConnectionState) -> Unit) {
        listeners.remove(listener)
    }

    fun refresh(config: LithusConfig) {
        val pairing = config.pairing
        val next = if (config.connectionRequested && pairing != null) Target(pairing, config.deviceName, config.deviceId) else null
        if (next == target) return
        target = next
        retryDelay = 1000L
        handler.removeCallbacks(reconnect)
        clearSocket()
        if (next == null) updateState(ConnectionState.DISCONNECTED) else open()
    }

    /** Skips the backoff delay when the user is waiting to send something. */
    fun retryNow() {
        if (state != ConnectionState.RETRYING) return
        handler.removeCallbacks(reconnect)
        open()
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

    fun sendNotification(
        appName: String,
        packageName: String,
        title: String,
        text: String,
        timestamp: Long,
        replyId: String? = null,
        callId: String? = null,
    ): Boolean {
        val payload = JSONObject()
            .put("appName", appName.take(200))
            .put("packageName", packageName.take(255))
            .put("title", title.take(256))
            .put("text", text.take(1500))
            .put("timestamp", timestamp)
            .put("replyId", replyId)
            .put("callId", callId)
        val message = JSONObject().put("type", "notification").put("payload", payload)
        return send(message)
    }

    fun hasSentIcon(packageName: String): Boolean = packageName in sentIcons

    fun canSendIcon(packageName: String): Boolean =
        state == ConnectionState.CONNECTED && !hasSentIcon(packageName) &&
            socket?.let { it.queueSize() < MAX_PENDING_BYTES } == true

    fun sendAppIcon(packageName: String, pngBase64: String): Boolean {
        if (!canSendIcon(packageName)) return false
        val message = JSONObject().put("type", "app_icon").put("packageName", packageName)
            .put("mime", "image/png").put("data", pngBase64)
        if (!send(message)) return false
        sentIcons.add(packageName)
        return true
    }

    fun sendClosed(id: String) {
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
        return sendNotification("Lithus Test", "lithus.test", title, text, System.currentTimeMillis())
    }

    private fun open() {
        val (pairing, name, deviceId) = target ?: return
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
                                handler.postDelayed(ping, KEEPALIVE_MS)
                            }
                            "enc" -> {
                                require(state == ConnectionState.CONNECTED)
                                val seq = message.get("seq")
                                require(seq is Number && seq !is Double && seq.toLong() in (received + 1)..9_007_199_254_740_991L)
                                val box = LithusCrypto.Box(message.getString("iv"), message.getString("ct"))
                                val plaintext = JSONObject(LithusCrypto.open(key, box, seq.toString()))
                                received = seq.toLong()
                                when (plaintext.getString("type")) {
                                    "pong" -> if (awaitingPong) {
                                        awaitingPong = false
                                        handler.removeCallbacks(expectPong)
                                        handler.postDelayed(ping, KEEPALIVE_MS)
                                    }
                                    "ack", "done", "failed" ->
                                        replies[plaintext.optString("id")]?.invoke(plaintext.getString("type"))
                                    else -> inbox?.invoke(plaintext)
                                }
                                execute(plaintext)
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
                handler.post { fail(webSocket, rejected = code == 4001 || code == 4003) }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                handler.post { fail(webSocket, rejected = response?.code == 401 || t is SSLException) }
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
            updateState(ConnectionState.REJECTED)
        } else if (target != null) {
            updateState(ConnectionState.RETRYING)
            handler.postDelayed(reconnect, retryDelay)
            retryDelay = (retryDelay * 2).coerceAtMost(MAX_RETRY_MS)
        }
    }

    private fun clearSocket() {
        handler.removeCallbacks(ping)
        handler.removeCallbacks(expectPong)
        handler.removeCallbacks(expectAuth)
        awaitingPong = false
        proofSent = false
        sent = 0
        received = 0
        sentIcons.clear()
        val previous = socket
        socket = null
        previous?.cancel()
        replies.values.toList().forEach { it("failed") }
        replies.clear()
    }

    private fun updateState(next: ConnectionState) {
        if (next == state) return
        state = next
        listeners.toList().forEach { it(next) }
    }
}
