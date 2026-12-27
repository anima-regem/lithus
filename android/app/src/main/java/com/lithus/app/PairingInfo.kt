package com.lithus.app

import java.net.URI

data class PairingInfo private constructor(val host: String, val port: Int, val token: String) {
    companion object {
        const val DEFAULT_PORT = 8765
        private val tokenPattern = Regex("[0-9a-f]{32}")
        private val hostPattern = Regex("[a-zA-Z0-9.-]{1,253}")

        fun fromFields(host: String, port: String, token: String): PairingInfo? {
            val address = host.trim()
            val portNumber = port.trim().toIntOrNull() ?: return null
            val key = token.trim()
            if (portNumber !in 1..65535 || !tokenPattern.matches(key) || !hostPattern.matches(address)) return null
            if (URI.create("lithus://$address:$portNumber").host != address) return null
            return PairingInfo(address, portNumber, key)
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
    val tokenQuery = input.rawQuery?.takeIf { it.startsWith("token=") } ?: return null
    return PairingInfo.fromFields(host, input.port.toString(), tokenQuery.removePrefix("token="))
}
