package com.lithus.app

import android.Manifest
import android.app.Activity
import android.app.StatusBarManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.lithus.app.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private lateinit var config: LithusConfig
    private val connectionListener: (ConnectionState) -> Unit = ::showConnection
    private val companionManager by lazy { LithusCompanionManager(this) }
    private var connected = false
    private var associationPending = false
    private val associationLauncher = registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) {
        finishAssociation(companionManager.hasActiveAssociation())
    }
    private val scannerLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK && !config.connectionRequested) {
            result.data?.readScannedPairing()?.let { pairing ->
                showPairing(pairing)
                connect(pairing)
            }
        }
    }
    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) openScanner() else showCameraMessage(R.string.camera_permission_denied)
    }

    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        config = LithusConfig(this)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, insets ->
            val padding = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            view.setPadding(padding.left, padding.top, padding.right, padding.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(binding.root)

        val savedPairing = config.pairing
        binding.hostInput.setText(savedPairing?.host.orEmpty())
        binding.portInput.setText((savedPairing?.port ?: PairingInfo.DEFAULT_PORT).toString())
        binding.keyInput.setText(savedPairing?.key.orEmpty())
        binding.pinInput.setText(savedPairing?.pin.orEmpty())
        binding.deviceNameInput.setText(config.deviceName)
        binding.forwardingSwitch.isChecked = config.enabled
        binding.forwardingSwitch.setOnCheckedChangeListener { _, checked ->
            config.enabled = checked
            if (!checked) LithusRelayClient.clearPending()
        }

        binding.grantAccess.setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }
        binding.associateMac.setOnClickListener { startAssociation() }
        binding.scanQrCode.setOnClickListener { scanQrCode() }
        binding.usePairingUri.setOnClickListener { loadPairingUri(binding.pairingUriInput.text.toString()) }
        binding.connectButton.setOnClickListener { toggleConnection() }
        binding.sendTestOtp.setOnClickListener { sendTest("otp") }
        binding.sendTestCall.setOnClickListener { sendTest("missed_call") }
        binding.sendClipboard.setOnClickListener { startActivity(Intent(this, ClipboardActivity::class.java)) }
        setUpTileButton()
        if (savedInstanceState == null) handlePairingIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        LithusRelayClient.refresh(this, config)
        LithusRelayClient.probe()
        LithusRelayClient.addListener(connectionListener)
    }

    override fun onResume() {
        super.onResume()
        val granted = packageName in NotificationManagerCompat.getEnabledListenerPackages(this)
        binding.accessStatus.setText(if (granted) R.string.access_granted else R.string.access_missing)
        binding.grantAccess.isEnabled = !granted
        showAssociation()
    }

    override fun onStop() {
        LithusRelayClient.removeListener(connectionListener)
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handlePairingIntent(intent)
    }

    private fun handlePairingIntent(intent: Intent) {
        if (intent.action == Intent.ACTION_VIEW) intent.dataString?.let(::loadPairingUri)
    }

    private fun loadPairingUri(uri: String) {
        if (config.connectionRequested) {
            binding.pairingFeedback.setText(R.string.disconnect_first)
            return
        }
        val pairing = parsePairingUri(uri)
        if (pairing == null) {
            binding.pairingFeedback.setText(R.string.invalid_pairing_uri)
            return
        }
        showPairing(pairing)
        binding.pairingFeedback.setText(R.string.pairing_loaded)
    }

    private fun showPairing(pairing: PairingInfo) {
        binding.hostInput.setText(pairing.host)
        binding.portInput.setText(pairing.port.toString())
        binding.keyInput.setText(pairing.key)
        binding.pinInput.setText(pairing.pin)
        binding.pairingUriInput.text?.clear()
    }

    private fun scanQrCode() {
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            showCameraMessage(R.string.camera_unavailable)
        } else if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            openScanner()
        } else {
            cameraPermission.launch(Manifest.permission.CAMERA)
        }
    }

    private fun openScanner() {
        if (!config.connectionRequested) scannerLauncher.launch(Intent(this, QrScannerActivity::class.java))
    }

    private fun showCameraMessage(message: Int) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
    }

    private fun connect(pairing: PairingInfo) {
        config.savePairing(pairing, binding.deviceNameInput.text.toString())
        // Links and files from the Mac arrive as notifications.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        binding.pairingFeedback.text = ""
        LithusRelayClient.refresh(this, config)
    }

    private fun toggleConnection() {
        if (config.connectionRequested) {
            config.connectionRequested = false
        } else {
            val pairing = PairingInfo.fromFields(
                binding.hostInput.text.toString(),
                binding.portInput.text.toString(),
                binding.keyInput.text.toString(),
                binding.pinInput.text.toString(),
            )
            if (pairing == null) {
                binding.pairingFeedback.setText(R.string.invalid_pairing_details)
                return
            }
            connect(pairing)
            return
        }
        binding.pairingFeedback.text = ""
        LithusRelayClient.refresh(this, config)
    }

    private fun setUpTileButton() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            binding.addTile.visibility = View.GONE
            return
        }
        binding.addTile.setOnClickListener {
            getSystemService(StatusBarManager::class.java).requestAddTileService(
                ComponentName(this, SendClipboardTile::class.java),
                getString(R.string.send_clipboard),
                Icon.createWithResource(this, R.drawable.ic_send_clipboard),
                mainExecutor,
            ) {}
        }
    }

    private fun showConnection(state: ConnectionState) {
        connected = state == ConnectionState.CONNECTED
        val requested = config.connectionRequested
        binding.connectButton.setText(if (requested) R.string.disconnect else R.string.connect)
        listOf(
            binding.pairingUriInput, binding.hostInput, binding.portInput,
            binding.keyInput, binding.pinInput, binding.deviceNameInput, binding.usePairingUri,
            binding.scanQrCode,
        ).forEach { it.isEnabled = !requested }
        binding.connectionStatus.setText(when (state) {
            ConnectionState.DISCONNECTED -> R.string.connection_disconnected
            ConnectionState.CONNECTING -> R.string.connection_connecting
            ConnectionState.CONNECTED -> R.string.connection_connected
            ConnectionState.RETRYING -> R.string.connection_retrying
            ConnectionState.REJECTED -> R.string.connection_rejected
        })
        binding.sendTestOtp.isEnabled = connected
        binding.sendTestCall.isEnabled = connected
        showAssociation()
    }

    private fun startAssociation() {
        if (companionManager.state(connected, associationPending) != CompanionAssociationState.READY) return
        associationPending = true
        binding.associationFeedback.text = ""
        showAssociation()
        companionManager.associate(associationLauncher, { !isFinishing && !isDestroyed }, ::finishAssociation)
    }

    private fun finishAssociation(success: Boolean) {
        associationPending = false
        binding.associationFeedback.setText(
            if (success) R.string.association_refresh_access else R.string.association_incomplete,
        )
        showAssociation()
    }

    private fun showAssociation() {
        val state = companionManager.state(connected, associationPending)
        binding.associationStatus.setText(when (state) {
            CompanionAssociationState.NOT_REQUIRED -> R.string.association_not_required
            CompanionAssociationState.UNAVAILABLE -> R.string.association_unavailable
            CompanionAssociationState.ASSOCIATED -> R.string.association_active
            CompanionAssociationState.AWAITING_APPROVAL -> R.string.association_pending
            CompanionAssociationState.CONNECT_FIRST -> R.string.association_connect_first
            CompanionAssociationState.READY -> R.string.association_missing
        })
        binding.associateMac.isEnabled = state == CompanionAssociationState.READY
    }

    private fun sendTest(type: String) {
        binding.testFeedback.setText(
            if (LithusRelayClient.sendTestNotification(type)) R.string.test_sent else R.string.test_not_sent,
        )
    }
}
