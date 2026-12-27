package com.lithus.app

import android.app.KeyguardManager
import android.app.Notification
import android.app.PendingIntent
import android.content.pm.PackageManager
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

class LithusNotificationListener : NotificationListenerService() {
    private val config by lazy { LithusConfig(this) }

    private val registry = ActionRegistry()
    private val commands: (RemoteCommand) -> CommandResult = ::perform

    override fun onListenerConnected() {
        LithusRelayClient.commandHandler = commands
        LithusRelayClient.refresh(config)
    }

    override fun onListenerDisconnected() {
        if (LithusRelayClient.commandHandler === commands) LithusRelayClient.commandHandler = null
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification) {
        registry.remove(sbn.key).forEach(LithusRelayClient::sendClosed)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        if (!config.enabled || !config.connectionRequested || sbn.packageName == packageName) return
        val notification = sbn.notification
        if (declineIntent(notification) != null) {
            forwardCall(sbn)
            return
        }
        // An answered or ended call keeps its key but can no longer be declined.
        if (registry.find(sbn.key, call = true)) registry.remove(sbn.key).forEach(LithusRelayClient::sendClosed)
        if (notification.flags and EXCLUDED_FLAGS != 0 || endsWithOwnMessage(notification)) return
        val extras = notification.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val text = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.takeIf { it.isNotBlank() }
            ?: extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        if (title.isBlank() && text.isBlank()) return
        val appName = resolveAppName(sbn.packageName)
        val replyId = replyAction(notification)?.let { register(sbn, conversationIdentity(notification), call = false).id }
        if (LithusRelayClient.sendNotification(appName, sbn.packageName, title, text, sbn.postTime, replyId = replyId)) {
            forwardAppIcon(sbn)
        }
    }

    // Incoming calls are ongoing notifications and are reposted while ringing, so send each one once.
    private fun forwardCall(sbn: StatusBarNotification) {
        val registration = register(sbn, "", call = true)
        if (!registration.added) return
        val extras = sbn.notification.extras
        val appName = resolveAppName(sbn.packageName)
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.takeIf { it.isNotBlank() } ?: appName
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.takeIf { it.isNotBlank() }
            ?: "Incoming call"
        val sent = LithusRelayClient.sendNotification(
            appName, sbn.packageName, title, text, sbn.postTime, callId = registration.id,
        )
        if (sent) forwardAppIcon(sbn) else registry.remove(sbn.key)
    }

    private fun forwardAppIcon(sbn: StatusBarNotification) {
        val packageName = sbn.packageName
        if (!LithusRelayClient.canSendIcon(packageName)) return
        try {
            val drawable = try {
                packageManager.getApplicationIcon(packageName)
            } catch (_: PackageManager.NameNotFoundException) {
                sbn.notification.smallIcon?.loadDrawable(this)
            } ?: return
            val icon = AppIconEncoder.encode(drawable) ?: return
            LithusRelayClient.sendAppIcon(packageName, icon)
        } catch (_: Exception) {
            // Icon delivery is optional; the notification was already forwarded.
        }
    }

    private fun register(sbn: StatusBarNotification, identity: String, call: Boolean): ActionRegistry.Registration =
        registry.register(sbn.key, identity, call).also { it.replaced.forEach(LithusRelayClient::sendClosed) }

    private fun perform(command: RemoteCommand): CommandResult {
        if (!config.enabled) return CommandResult.FAILED
        val target = registry.find(command.id) ?: return CommandResult.GONE
        if (target.call != (command is RemoteCommand.Decline)) return CommandResult.GONE
        val active = getActiveNotifications(arrayOf(target.key)) ?: return CommandResult.FAILED
        val notification = active.firstOrNull()?.notification ?: return CommandResult.GONE
        return try {
            when (command) {
                is RemoteCommand.Decline -> {
                    val decline = declineIntent(notification) ?: return CommandResult.GONE
                    decline.send()
                }
                is RemoteCommand.Reply -> {
                    if (conversationIdentity(notification) != target.identity) return CommandResult.GONE
                    val reply = replyAction(notification) ?: return CommandResult.GONE
                    if (requiresUnlock(reply)) return CommandResult.LOCKED
                    sendReply(this, reply, command.text)
                }
            }
            CommandResult.OK
        } catch (_: PendingIntent.CanceledException) {
            CommandResult.GONE
        }
    }

    private fun requiresUnlock(action: Notification.Action): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && action.isAuthenticationRequired &&
            getSystemService(KeyguardManager::class.java).isDeviceLocked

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
