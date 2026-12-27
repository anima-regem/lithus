package com.lithus.app

import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.UseCaseGroup
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.doOnLayout
import com.lithus.app.databinding.ActivityQrScannerBinding
import java.util.concurrent.Executors

class QrScannerActivity : AppCompatActivity() {
    private lateinit var binding: ActivityQrScannerBinding
    private val cameraExecutor = Executors.newSingleThreadExecutor()
    private var session: Any? = null
    private var camera: ScannerCamera? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityQrScannerBinding.inflate(layoutInflater)
        setContentView(binding.root)
        window.setBackgroundDrawable(Backdrop(this))
        glaze(binding.scanHeader)
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, insets ->
            val padding = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(padding.left, padding.top, padding.right, padding.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(binding.root)
        binding.cancelScan.setOnClickListener { stopCamera(); finish() }
    }

    override fun onStart() {
        super.onStart()
        if (isFinishing) return
        val active = Any()
        session = active
        binding.cameraPreview.doOnLayout { bindCamera(active) }
    }

    private fun bindCamera(active: Any) {
        if (session !== active || isFinishing) return
        val mainExecutor = ContextCompat.getMainExecutor(this)
        val providerFuture = ProcessCameraProvider.getInstance(this)
        providerFuture.addListener({
            if (session !== active || isFinishing) return@addListener
            try {
                val provider = providerFuture.get()
                val selector = if (provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) {
                    CameraSelector.DEFAULT_BACK_CAMERA
                } else {
                    CameraSelector.DEFAULT_FRONT_CAMERA
                }
                val preview = Preview.Builder().build().also { it.surfaceProvider = binding.cameraPreview.surfaceProvider }
                val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                val useCases = UseCaseGroup.Builder()
                    .addUseCase(preview)
                    .addUseCase(analysis)
                    .setViewPort(checkNotNull(binding.cameraPreview.viewPort))
                    .build()
                camera = ScannerCamera(provider, preview, analysis)
                var submitted = false
                analysis.setAnalyzer(cameraExecutor) { image ->
                    val pairing = try {
                        if (submitted) null else image.decodePairing()
                    } finally {
                        image.close()
                    }
                    if (pairing != null) {
                        submitted = true
                        mainExecutor.execute {
                            if (session === active && !isFinishing) {
                                stopCamera()
                                setResult(RESULT_OK, pairing.asScanResult())
                                finish()
                            }
                        }
                    }
                }
                provider.bindToLifecycle(this, selector, useCases)
            } catch (_: Exception) {
                stopCamera()
                Toast.makeText(this, R.string.camera_unavailable, Toast.LENGTH_LONG).show()
                finish()
            }
        }, mainExecutor)
    }

    override fun onStop() {
        stopCamera()
        super.onStop()
    }

    override fun onDestroy() {
        cameraExecutor.shutdown()
        super.onDestroy()
    }

    private fun stopCamera() {
        session = null
        camera?.let {
            it.analysis.clearAnalyzer()
            it.provider.unbind(it.preview, it.analysis)
        }
        camera = null
    }

    private fun ImageProxy.decodePairing(): PairingInfo? {
        val plane = planes.firstOrNull() ?: return null
        val buffer = plane.buffer.slice()
        if (plane.pixelStride != 1 || width <= 0 || height <= 0 ||
            plane.rowStride < width || (height - 1L) * plane.rowStride + width > buffer.limit()
        ) return null
        val luminance = ByteArray(width * height)
        for (row in 0 until height) {
            buffer.position(row * plane.rowStride)
            buffer.get(luminance, row * width, width)
        }
        val crop = cropRect
        return QrCodeDecoder.decode(
            luminance, width, height, imageInfo.rotationDegrees,
            crop.left, crop.top, crop.width(), crop.height(),
        )
    }

    private data class ScannerCamera(val provider: ProcessCameraProvider, val preview: Preview, val analysis: ImageAnalysis)
}

private fun PairingInfo.asScanResult() = Intent().apply {
    putExtra("host", host)
    putExtra("port", port)
    putExtra("key", key)
    putExtra("pin", pin)
}

internal fun Intent.readScannedPairing(): PairingInfo? = PairingInfo.fromFields(
    getStringExtra("host").orEmpty(),
    getIntExtra("port", 0).toString(),
    getStringExtra("key").orEmpty(),
    getStringExtra("pin").orEmpty(),
)
