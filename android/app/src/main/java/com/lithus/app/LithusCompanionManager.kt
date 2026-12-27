package com.lithus.app

import android.companion.AssociationInfo
import android.companion.AssociationRequest
import android.companion.BluetoothDeviceFilter
import android.companion.CompanionDeviceManager
import android.content.Context
import android.content.IntentSender
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest

internal class LithusCompanionManager(private val context: Context) {
    private val manager = if (context.packageManager.hasSystemFeature(PackageManager.FEATURE_COMPANION_DEVICE_SETUP)) {
        context.getSystemService(CompanionDeviceManager::class.java)
    } else null

    fun state(connected: Boolean, requesting: Boolean) = companionAssociationState(
        required = Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM,
        available = manager != null,
        associated = hasActiveAssociation(),
        requesting = requesting,
        connected = connected,
    )

    @Suppress("DEPRECATION")
    fun hasActiveAssociation(): Boolean {
        val cdm = manager ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            cdm.myAssociations.isNotEmpty()
        } else {
            cdm.associations.isNotEmpty()
        }
    }

    fun associate(
        launcher: ActivityResultLauncher<IntentSenderRequest>,
        isActive: () -> Boolean,
        onResult: (Boolean) -> Unit,
    ) {
        val cdm = manager ?: return onResult(false)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return onResult(false)
        val request = AssociationRequest.Builder()
            .addDeviceFilter(BluetoothDeviceFilter.Builder().build())
            .setSingleDevice(false)
            .build()
        try {
            cdm.associate(request, context.mainExecutor, object : CompanionDeviceManager.Callback() {
                override fun onAssociationPending(intentSender: IntentSender) {
                    if (isActive()) launcher.launch(IntentSenderRequest.Builder(intentSender).build())
                }

                override fun onAssociationCreated(associationInfo: AssociationInfo) {
                    if (isActive()) onResult(true)
                }

                override fun onFailure(error: CharSequence?) {
                    if (isActive()) onResult(false)
                }
            })
        } catch (_: SecurityException) {
            onResult(false)
        } catch (_: IllegalStateException) {
            onResult(false)
        }
    }
}
