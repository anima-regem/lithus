package com.lithus.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Fires only while notifications are waiting for an unreachable Mac. */
class RetryReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        LithusRelayClient.refresh(context, LithusConfig(context))
        LithusRelayClient.retryNow()
    }
}
