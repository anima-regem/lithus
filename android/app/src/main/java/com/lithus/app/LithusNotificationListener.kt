package com.lithus.app

import android.app.Notification
import android.content.pm.PackageManager
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

class LithusNotificationListener : NotificationListenerService() {
    private val config by lazy { LithusConfig(this) }

    override fun onListenerConnected() {
        LithusRelayClient.refresh(this, config)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        if (!config.enabled || !config.connectionRequested || sbn.packageName == packageName) return
        val notification = sbn.notification
        if (notification.flags and EXCLUDED_FLAGS != 0) return
        val extras = notification.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val text = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.takeIf { it.isNotBlank() }
            ?: extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        if (title.isBlank() && text.isBlank()) return
        val appName = resolveAppName(sbn.packageName)
        LithusRelayClient.refresh(this, config)
        LithusRelayClient.sendNotification(
            appName, sbn.packageName, title, text, sbn.postTime,
            "${sbn.key}|${notification.`when`}",
        )
    }

    @Suppress("DEPRECATION")
    private fun resolveAppName(packageName: String): String = try {
        val app = packageManager.getApplicationInfo(packageName, 0)
        packageManager.getApplicationLabel(app).toString().ifBlank { packageName }
    } catch (_: PackageManager.NameNotFoundException) {
        packageName
    }

    private companion object {
        const val EXCLUDED_FLAGS =
            Notification.FLAG_ONGOING_EVENT or Notification.FLAG_FOREGROUND_SERVICE or Notification.FLAG_GROUP_SUMMARY
    }
}
