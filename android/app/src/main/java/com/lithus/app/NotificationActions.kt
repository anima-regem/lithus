package com.lithus.app

import android.app.Notification
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat

// Framework keys set by Notification.CallStyle and NotificationCompat.CallStyle.
private const val EXTRA_CALL_TYPE = "android.callType"
private const val EXTRA_DECLINE_INTENT = "android.declineIntent"
private const val CALL_TYPE_INCOMING = 1
private val declineLabel = Regex("decline|reject", RegexOption.IGNORE_CASE)

/** Returns the decline action of a ringing call, never the hang-up action of an answered one. */
@Suppress("DEPRECATION")
internal fun declineIntent(notification: Notification): PendingIntent? {
    val extras = notification.extras
    if (extras.containsKey(EXTRA_CALL_TYPE)) {
        if (extras.getInt(EXTRA_CALL_TYPE) != CALL_TYPE_INCOMING) return null
        return extras.getParcelable(EXTRA_DECLINE_INTENT)
    }
    if (notification.category != Notification.CATEGORY_CALL || notification.fullScreenIntent == null) return null
    return notification.actions?.firstOrNull { declineLabel.matches(it.title?.toString().orEmpty().trim()) }
        ?.actionIntent
}

internal fun replyAction(notification: Notification): Notification.Action? {
    val actions = notification.actions.orEmpty().filter { action ->
        action.remoteInputs?.any { it.allowFreeFormInput } == true
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        actions.firstOrNull { it.semanticAction == Notification.Action.SEMANTIC_ACTION_REPLY }?.let { return it }
    }
    return actions.firstOrNull()
}

/** Identifies the conversation, so a reused notification slot cannot redirect a reply. */
internal fun conversationIdentity(notification: Notification): String =
    notification.shortcutId
        ?: notification.extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)?.toString()
        ?: notification.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()

/** True when the update only adds the user's own message, such as the reply just sent from the Mac. */
internal fun endsWithOwnMessage(notification: Notification): Boolean {
    val last = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(notification)
        ?.messages?.lastOrNull() ?: return false
    return last.person == null
}

internal fun sendReply(context: Context, action: Notification.Action, text: String) {
    val inputs = action.remoteInputs ?: return
    val results = Bundle()
    inputs.filter { it.allowFreeFormInput }.forEach { results.putCharSequence(it.resultKey, text) }
    val intent = Intent()
    RemoteInput.addResultsToIntent(inputs, intent, results)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        RemoteInput.setResultsSource(intent, RemoteInput.SOURCE_FREE_FORM_INPUT)
    }
    action.actionIntent.send(context, 0, intent)
}
