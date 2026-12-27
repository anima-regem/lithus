package com.lithus.app

import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.lithus.app.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private lateinit var config: LithusConfig
    private val connectionListener: (ConnectionState) -> Unit = ::showConnection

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
        binding.forwardingSwitch.setOnCheckedChangeListener { _, checked -> config.enabled = checked }

        binding.grantAccess.setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }
        binding.usePairingUri.setOnClickListener { loadPairingUri(binding.pairingUriInput.text.toString()) }
        binding.connectButton.setOnClickListener { toggleConnection() }
        binding.sendTestOtp.setOnClickListener { sendTest("otp") }
        binding.sendTestCall.setOnClickListener { sendTest("missed_call") }
        if (savedInstanceState == null) handlePairingIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        LithusRelayClient.refresh(config)
        LithusRelayClient.addListener(connectionListener)
    }

    override fun onResume() {
        super.onResume()
        val granted = packageName in NotificationManagerCompat.getEnabledListenerPackages(this)
        binding.accessStatus.setText(if (granted) R.string.access_granted else R.string.access_missing)
        binding.grantAccess.isEnabled = !granted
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
        binding.hostInput.setText(pairing.host)
        binding.portInput.setText(pairing.port.toString())
        binding.keyInput.setText(pairing.key)
        binding.pinInput.setText(pairing.pin)
        binding.pairingUriInput.text?.clear()
        binding.pairingFeedback.setText(R.string.pairing_loaded)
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
            config.savePairing(pairing, binding.deviceNameInput.text.toString())
        }
        binding.pairingFeedback.text = ""
        LithusRelayClient.refresh(config)
    }

    private fun showConnection(state: ConnectionState) {
        val requested = config.connectionRequested
        binding.connectButton.setText(if (requested) R.string.disconnect else R.string.connect)
        listOf(
            binding.pairingUriInput, binding.hostInput, binding.portInput,
            binding.keyInput, binding.pinInput, binding.deviceNameInput, binding.usePairingUri,
        ).forEach { it.isEnabled = !requested }
        binding.connectionStatus.setText(when (state) {
            ConnectionState.DISCONNECTED -> R.string.connection_disconnected
            ConnectionState.CONNECTING -> R.string.connection_connecting
            ConnectionState.CONNECTED -> R.string.connection_connected
            ConnectionState.RETRYING -> R.string.connection_retrying
            ConnectionState.REJECTED -> R.string.connection_rejected
        })
        binding.sendTestOtp.isEnabled = state == ConnectionState.CONNECTED
        binding.sendTestCall.isEnabled = state == ConnectionState.CONNECTED
    }

    private fun sendTest(type: String) {
        binding.testFeedback.setText(
            if (LithusRelayClient.sendTestNotification(type)) R.string.test_sent else R.string.test_not_sent,
        )
    }
}
