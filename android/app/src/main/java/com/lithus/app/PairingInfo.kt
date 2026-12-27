package com.lithus.app

import java.net.URI

data class PairingInfo private constructor(val host: String, val port: Int, val key: String, val pin: String) {
    companion object {
        const val DEFAULT_PORT = 8765
        private val hostPattern = Regex("[a-zA-Z0-9.-]{1,253}")

        fun fromFields(host: String, port: String, key: String, pin: String): PairingInfo? {
            val address = host.trim()
            val portNumber = port.trim().toIntOrNull() ?: return null
            val pairingKey = key.trim()
            val certificatePin = pin.trim()
            if (portNumber !in 1..65535 || !hostPattern.matches(address)) return null
            try {
                LithusCrypto.pairingBytes(pairingKey)
                LithusCrypto.pairingBytes(certificatePin)
            } catch (_: IllegalArgumentException) {
                return null
            }
            if (URI.create("lithus://$address:$portNumber").host != address) return null
            return PairingInfo(address, portNumber, pairingKey, certificatePin)
        }
    }
}

fun parsePairingUri(uri: String): PairingInfo? {
    val input = try {
        URI.create(uri.trim())
    } catch (_: IllegalArgumentException) {
        return null
    }
    if (input.scheme != "lithus" || input.userInfo != null || input.fragment != null ||
        input.rawPath !in listOf("", "/")
    ) return null
    val host = input.host ?: return null
    val parts = input.rawQuery?.split('&') ?: return null
    if (parts.size != 2) return null
    val key = parts.singleOrNull { it.startsWith("key=") }?.removePrefix("key=") ?: return null
    val pin = parts.singleOrNull { it.startsWith("pin=") }?.removePrefix("pin=") ?: return null
    return PairingInfo.fromFields(host, input.port.toString(), key, pin)
}
