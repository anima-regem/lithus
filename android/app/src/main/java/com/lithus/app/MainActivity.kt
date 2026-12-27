package com.lithus.app

import android.Manifest
import android.app.Activity
import android.app.StatusBarManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.text.format.DateFormat
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.PopupMenu
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.children
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import androidx.core.widget.TextViewCompat
import com.lithus.app.databinding.ActivityMainBinding
import java.util.Date

class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private lateinit var config: LithusConfig
    private val connectionListener: (ConnectionState) -> Unit = ::showConnection
    private val companionManager by lazy { LithusCompanionManager(this) }
    private var connected = false
    private var associationPending = false
    private var shownPaired: Boolean? = null
    private val largeText get() = resources.configuration.fontScale > 1.15f
    private val manualOpen get() = binding.manualPanel.visibility == View.VISIBLE
    private val linkOpen get() = binding.linkPanel.visibility == View.VISIBLE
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
    private val filePicker = registerForActivityResult(ActivityResultContracts.GetMultipleContents(), ::sendFiles)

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
        window.setBackgroundDrawable(Backdrop(this))
        glaze(
            binding.header, binding.macPanel, binding.sendCard, binding.forwardCard,
            binding.permissionsCard, binding.pairCard, binding.lastCard,
        )
        if (largeText) listOf(binding.macRow, binding.sendActions, binding.lastRow).forEach(::stack)
        else if (resources.configuration.screenWidthDp < 360) stack(binding.sendActions)
        showDisclosure(
            savedInstanceState?.getBoolean(MANUAL_OPEN) == true,
            savedInstanceState?.getBoolean(LINK_OPEN) == true,
        )

        val savedPairing = config.pairing
        binding.hostInput.setText(savedPairing?.host.orEmpty())
        binding.portInput.setText((savedPairing?.port ?: PairingInfo.DEFAULT_PORT).toString())
        binding.keyInput.setText(savedPairing?.key.orEmpty())
        binding.pinInput.setText(savedPairing?.pin.orEmpty())
        binding.deviceNameInput.setText(config.deviceName)
        binding.forwardingSwitch.isChecked = config.enabled
        showForwarding(config.enabled)
        binding.forwardingSwitch.setOnCheckedChangeListener { _, checked ->
            config.enabled = checked
            if (!checked) LithusRelayClient.clearPending()
            showForwarding(checked)
        }
        binding.manualToggle.setOnClickListener {
            showDisclosure(!manualOpen, linkOpen)
        }
        binding.showKey.setOnClickListener { toggleKey() }
        binding.sendFile.setOnClickListener {
            try {
                filePicker.launch("*/*")
            } catch (_: ActivityNotFoundException) {
                Toast.makeText(this, R.string.no_file_picker, Toast.LENGTH_LONG).show()
            }
        }
        binding.sendLink.setOnClickListener {
            showDisclosure(manualOpen, !linkOpen)
            if (linkOpen) binding.linkInput.requestFocus()
        }
        binding.sendLinkNow.setOnClickListener { sendLink() }
        binding.linkInput.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_SEND) sendLink()
            action == EditorInfo.IME_ACTION_SEND
        }

        binding.grantAccess.setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }
        binding.associateMac.setOnClickListener { startAssociation() }
        binding.scanQrCode.setOnClickListener { scanQrCode() }
        binding.usePairingUri.setOnClickListener { loadPairingUri(binding.pairingUriInput.text.toString()) }
        binding.connectButton.setOnClickListener { toggleConnection() }
        binding.manualConnect.setOnClickListener { toggleConnection() }
        binding.sendTest.setOnClickListener(::chooseTest)
        binding.sendClipboard.setOnClickListener { startActivity(Intent(this, ClipboardActivity::class.java)) }
        setUpTileButton()
        if (savedInstanceState == null) handlePairingIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        LithusRelayClient.refresh(this, config)
        LithusRelayClient.probe()
        LithusRelayClient.addListener(connectionListener)
        LithusRelayClient.onForwarded = ::showLastForwarded
        showLastForwarded()
    }

    override fun onResume() {
        super.onResume()
        val granted = packageName in NotificationManagerCompat.getEnabledListenerPackages(this)
        binding.accessStatus.setText(if (granted) R.string.access_granted else R.string.access_missing)
        binding.accessStatus.isVisible = granted
        binding.grantAccess.isVisible = !granted
        binding.accessHint.isVisible = !granted
        showAssociation()
    }

    override fun onStop() {
        LithusRelayClient.removeListener(connectionListener)
        LithusRelayClient.onForwarded = null
        super.onStop()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean(MANUAL_OPEN, manualOpen)
        outState.putBoolean(LINK_OPEN, linkOpen)
        super.onSaveInstanceState(outState)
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
            binding.pairingFeedback.say(R.string.disconnect_first)
            return
        }
        val pairing = parsePairingUri(uri)
        if (pairing == null) {
            binding.pairingFeedback.say(R.string.invalid_pairing_uri)
            showDisclosure(true, linkOpen)
            return
        }
        showPairing(pairing)
        binding.pairingFeedback.say(R.string.pairing_loaded)
        // Before the first pairing, Connect lives with the manual fields.
        if (config.pairing == null) showDisclosure(true, linkOpen)
    }

    private fun showPairing(pairing: PairingInfo) {
        binding.hostInput.setText(pairing.host)
        binding.portInput.setText(pairing.port.toString())
        binding.keyInput.setText(pairing.key)
        binding.pinInput.setText(pairing.pin)
        binding.pairingUriInput.text?.clear()
    }

    private fun scanQrCode() {
        if (config.connectionRequested) {
            binding.pairingFeedback.say(R.string.disconnect_first)
        } else if (!packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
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
        binding.pairingFeedback.say(null)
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
                binding.pairingFeedback.say(R.string.invalid_pairing_details)
                showDisclosure(true, linkOpen)
                return
            }
            connect(pairing)
            return
        }
        binding.pairingFeedback.say(null)
        LithusRelayClient.refresh(this, config)
    }

    private fun setUpTileButton() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            binding.addTile.isVisible = false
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
        binding.manualConnect.isVisible = !requested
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
        binding.sendTest.isEnabled = connected
        binding.statusCapsule.setText(when (state) {
            ConnectionState.DISCONNECTED -> R.string.capsule_disconnected
            ConnectionState.CONNECTING -> R.string.capsule_connecting
            ConnectionState.CONNECTED -> R.string.capsule_connected
            ConnectionState.RETRYING -> R.string.capsule_retrying
            ConnectionState.REJECTED -> R.string.capsule_rejected
        })
        val dot = when (state) {
            ConnectionState.CONNECTED -> R.color.lithus_connected
            ConnectionState.REJECTED -> R.color.lithus_danger
            else -> R.color.lithus_text_secondary
        }
        TextViewCompat.setCompoundDrawableTintList(
            binding.statusCapsule, ColorStateList.valueOf(ContextCompat.getColor(this, dot)),
        )
        val pairing = config.pairing
        binding.macAddress.isVisible = pairing != null
        if (pairing != null) binding.macAddress.text = getString(R.string.mac_address, pairing.host, pairing.port)
        showPaired(pairing != null)
        showAssociation()
    }

    /** A paired phone gets the one-page summary; until then pairing comes first and everything is explained. */
    private fun showPaired(paired: Boolean) {
        binding.macPanel.isVisible = paired
        binding.lastCard.isVisible = paired
        binding.sendHint.isVisible = !paired
        binding.forwardingDetail.isVisible = !paired || !config.enabled
        binding.pairDetail.setText(if (paired) R.string.pair_detail_paired else R.string.pair_detail)
        if (shownPaired == paired) return
        if (shownPaired == false) showDisclosure(false, linkOpen)
        shownPaired = paired
        val column = binding.column
        column.removeView(binding.pairCard)
        val after = if (paired) binding.permissionsCard else binding.header
        column.addView(binding.pairCard, column.indexOfChild(after) + 1)
        if (paired && !largeText) unstack(binding.pairRow) else stack(binding.pairRow)
    }

    /** Side by side, labels break mid-word at large text sizes, so a row turns into a column. */
    private fun stack(row: LinearLayout) {
        row.orientation = LinearLayout.VERTICAL
        row.children.forEachIndexed { index, child ->
            child.updateLayoutParams<LinearLayout.LayoutParams> {
                width = LinearLayout.LayoutParams.MATCH_PARENT
                weight = 0f
                marginStart = 0
                if (index > 0) topMargin = 0
            }
        }
    }

    private fun unstack(row: LinearLayout) {
        row.orientation = LinearLayout.HORIZONTAL
        val (text, button) = row.children.toList()
        text.updateLayoutParams<LinearLayout.LayoutParams> {
            width = 0
            weight = 1f
        }
        button.updateLayoutParams<LinearLayout.LayoutParams> {
            width = LinearLayout.LayoutParams.WRAP_CONTENT
            marginStart = resources.getDimensionPixelSize(R.dimen.lithus_gap)
        }
    }

    private fun showDisclosure(manual: Boolean, link: Boolean) {
        binding.manualPanel.visibility = if (manual) View.VISIBLE else View.GONE
        binding.manualToggle.setText(if (manual) R.string.manual_hide else R.string.manual_show)
        binding.linkPanel.visibility = if (link) View.VISIBLE else View.GONE
    }

    private fun showForwarding(enabled: Boolean) {
        binding.forwardingState.setText(if (enabled) R.string.forwarding_on else R.string.forwarding_off)
        binding.forwardingDetail.isVisible = config.pairing == null || !enabled
    }

    private fun showLastForwarded() {
        val last = LithusRelayClient.lastForwarded
        binding.lastForwarded.text = if (last == null) {
            getString(R.string.last_forwarded_none)
        } else {
            getString(R.string.last_forwarded_value, last.appName, DateFormat.getTimeFormat(this).format(Date(last.at)))
        }
    }

    private fun toggleKey() {
        val input = binding.keyInput
        val reveal = input.inputType and InputType.TYPE_TEXT_VARIATION_PASSWORD != 0
        val cursor = input.selectionEnd
        input.inputType = InputType.TYPE_CLASS_TEXT or
            if (reveal) InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS else InputType.TYPE_TEXT_VARIATION_PASSWORD
        input.setSelection(cursor.coerceAtLeast(0))
        binding.showKey.setText(if (reveal) R.string.hide_key else R.string.show_key)
    }

    private fun sendFiles(uris: List<Uri>) {
        if (uris.isEmpty()) return
        // The clip carries the picker's read grant over to the sending window.
        val clip = ClipData.newRawUri(null, uris.first())
        uris.drop(1).forEach { clip.addItem(ClipData.Item(it)) }
        val intent = Intent(this, ShareActivity::class.java)
            .setAction(Intent.ACTION_SEND_MULTIPLE)
            .putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris))
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = clip
        startActivity(intent)
    }

    private fun sendLink() {
        val link = webLink(binding.linkInput.text.toString())
        binding.linkError.visibility = if (link == null) View.VISIBLE else View.GONE
        if (link == null) {
            binding.linkError.setText(R.string.invalid_link)
            return
        }
        startActivity(
            Intent(this, ShareActivity::class.java).setAction(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, link),
        )
    }

    private fun startAssociation() {
        if (companionManager.state(connected, associationPending) != CompanionAssociationState.READY) return
        associationPending = true
        binding.associationFeedback.say(null)
        showAssociation()
        companionManager.associate(associationLauncher, { !isFinishing && !isDestroyed }, ::finishAssociation)
    }

    private fun finishAssociation(success: Boolean) {
        associationPending = false
        binding.associationFeedback.say(
            if (success) R.string.association_refresh_access else R.string.association_incomplete,
        )
        showAssociation()
    }

    private fun showAssociation() {
        val state = companionManager.state(connected, associationPending)
        val status = when (state) {
            CompanionAssociationState.NOT_REQUIRED -> R.string.association_not_required
            CompanionAssociationState.UNAVAILABLE -> R.string.association_unavailable
            CompanionAssociationState.ASSOCIATED -> R.string.association_active
            else -> null
        }
        val hint = when (state) {
            CompanionAssociationState.UNAVAILABLE -> R.string.association_unavailable_hint
            CompanionAssociationState.AWAITING_APPROVAL -> R.string.association_pending
            CompanionAssociationState.CONNECT_FIRST -> R.string.association_connect_first
            CompanionAssociationState.READY -> R.string.association_missing
            else -> null
        }
        binding.associationStatus.say(status)
        binding.associationHint.say(hint)
        binding.associateMac.isEnabled = state == CompanionAssociationState.READY
        binding.associateMac.isVisible = status == null
    }

    private fun TextView.say(message: Int?) {
        if (message == null) text = "" else setText(message)
        isVisible = message != null
    }

    private fun chooseTest(anchor: View) {
        PopupMenu(this, anchor).apply {
            menu.add(R.string.send_test_otp).setOnMenuItemClickListener { sendTest("otp") }
            menu.add(R.string.send_test_call).setOnMenuItemClickListener { sendTest("missed_call") }
        }.show()
    }

    private fun sendTest(type: String): Boolean {
        binding.testFeedback.say(
            if (LithusRelayClient.sendTestNotification(type)) R.string.test_sent else R.string.test_not_sent,
        )
        return true
    }

    private companion object {
        const val MANUAL_OPEN = "manualOpen"
        const val LINK_OPEN = "linkOpen"
    }
}
