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
import org.json.JSONException
import org.json.JSONObject
import java.net.Proxy

enum class ConnectionState { DISCONNECTED, CONNECTING, CONNECTED, RETRYING, REJECTED }

@MainThread
object LithusRelayClient {
    private data class Target(val pairing: PairingInfo, val deviceName: String)

    private const val KEEPALIVE_MS = 20_000L
    private const val PONG_TIMEOUT_MS = 10_000L
    private const val MAX_RETRY_MS = 30_000L
    private const val MAX_PENDING_BYTES = 64 * 1024L
    private val handler = Handler(Looper.getMainLooper())
    private val client = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).build()
    private val listeners = mutableSetOf<(ConnectionState) -> Unit>()
    private var target: Target? = null
    private var socket: WebSocket? = null
    private var state = ConnectionState.DISCONNECTED
    private var retryDelay = 1000L
    private var awaitingPong = false

    private val reconnect = Runnable { open() }
    private val expectPong = Runnable { socket?.let { fail(it) } }
    private val ping = Runnable {
        val current = socket
        if (state == ConnectionState.CONNECTED && current != null) {
            if (current.send("""{"type":"ping"}""")) {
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
        val next = if (config.connectionRequested && pairing != null) Target(pairing, config.deviceName) else null
        if (next == target) return
        target = next
        retryDelay = 1000L
        handler.removeCallbacks(reconnect)
        clearSocket()
        if (next == null) updateState(ConnectionState.DISCONNECTED) else open()
    }

    fun sendNotification(appName: String, packageName: String, title: String, text: String, timestamp: Long): Boolean {
        val current = socket ?: return false
        if (state != ConnectionState.CONNECTED || current.queueSize() >= MAX_PENDING_BYTES) return false
        val payload = JSONObject()
            .put("appName", appName.take(200))
            .put("packageName", packageName.take(255))
            .put("title", title.take(256))
            .put("text", text.take(1500))
            .put("timestamp", timestamp)
        val message = JSONObject().put("type", "notification").put("payload", payload)
        return current.send(message.toString())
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
        val (pairing, name) = target ?: return
        val endpoint = HttpUrl.Builder()
            .scheme("http")
            .host(pairing.host)
            .port(pairing.port)
            .addPathSegments("ws/device")
            .addQueryParameter("token", pairing.token)
            .addQueryParameter("deviceName", name)
            .build()
        val request = Request.Builder().url(endpoint).build()
        updateState(ConnectionState.CONNECTING)
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                handler.post {
                    if (webSocket !== socket) return@post
                    retryDelay = 1000L
                    updateState(ConnectionState.CONNECTED)
                    handler.postDelayed(ping, KEEPALIVE_MS)
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                handler.post {
                    if (webSocket !== socket) return@post
                    try {
                        if (JSONObject(text).optString("type") == "pong" && awaitingPong) {
                            awaitingPong = false
                            handler.removeCallbacks(expectPong)
                            handler.postDelayed(ping, KEEPALIVE_MS)
                        }
                    } catch (_: JSONException) {
                        return@post
                    }
                }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                handler.post { fail(webSocket, rejected = code == 4001) }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                handler.post { fail(webSocket, rejected = response?.code == 401) }
            }
        })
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
        awaitingPong = false
        val previous = socket
        socket = null
        previous?.cancel()
    }

    private fun updateState(next: ConnectionState) {
        if (next == state) return
        state = next
        listeners.toList().forEach { it(next) }
    }
}
