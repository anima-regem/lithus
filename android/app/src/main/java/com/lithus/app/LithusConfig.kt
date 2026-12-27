package com.lithus.app

import android.content.Context
import android.os.Build
import java.util.UUID

class LithusConfig(context: Context) {
    private val preferences = context.getSharedPreferences("lithus", Context.MODE_PRIVATE)

    val pairing: PairingInfo?
        get() = PairingInfo.fromFields(
            preferences.getString("host", "").orEmpty(),
            preferences.getInt("port", PairingInfo.DEFAULT_PORT).toString(),
            preferences.getString("key", "").orEmpty(),
            preferences.getString("pin", "").orEmpty(),
        )

    val deviceName: String
        get() = preferences.getString("deviceName", null)?.takeIf(String::isNotBlank)
            ?: Build.MODEL.take(80).ifBlank { "Android phone" }

    val deviceId: String
        get() = preferences.getString("deviceId", null)
            ?: UUID.randomUUID().toString().also { preferences.edit().putString("deviceId", it).apply() }

    var enabled: Boolean
        get() = preferences.getBoolean("enabled", false)
        set(value) = preferences.edit().putBoolean("enabled", value).apply()

    var connectionRequested: Boolean
        get() = preferences.getBoolean("connectionRequested", false) && pairing != null
        set(value) = preferences.edit().putBoolean("connectionRequested", value).apply()

    fun savePairing(pairing: PairingInfo, deviceName: String) {
        preferences.edit()
            .putString("host", pairing.host)
            .putInt("port", pairing.port)
            .remove("token")
            .putString("key", pairing.key)
            .putString("pin", pairing.pin)
            .putString("deviceName", deviceName.trim().take(80).ifBlank { this.deviceName })
            .putBoolean("connectionRequested", true)
            .apply()
    }
}
