package com.lithus.app

import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import javax.net.ssl.X509TrustManager

object LithusCrypto {
    data class Box(val iv: String, val ct: String)

    private val random = SecureRandom()
    private val base64 = Base64.getEncoder()
    private val base64Url = Base64.getUrlEncoder().withoutPadding()

    private fun decode(encoded: String, url: Boolean): ByteArray {
        val bytes = (if (url) Base64.getUrlDecoder() else Base64.getDecoder()).decode(encoded)
        require((if (url) base64Url else base64).encodeToString(bytes) == encoded)
        return bytes
    }

    fun pairingBytes(encoded: String): ByteArray = decode(encoded, url = true).also {
        require(it.size == 32)
    }

    fun proof(key: ByteArray, nonce: String): String {
        val challenge = decode(nonce, url = false)
        require(challenge.size == 16)
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return base64.encodeToString(mac.doFinal(challenge))
    }

    fun seal(key: ByteArray, plaintext: String, aad: String): Box {
        val iv = ByteArray(12).also(random::nextBytes)
        val ct = cipher(Cipher.ENCRYPT_MODE, key, iv, aad).doFinal(plaintext.toByteArray(Charsets.UTF_8))
        return Box(base64.encodeToString(iv), base64.encodeToString(ct))
    }

    fun open(key: ByteArray, box: Box, aad: String): String {
        val iv = decode(box.iv, url = false)
        val ct = decode(box.ct, url = false)
        require(iv.size == 12 && ct.size >= 16)
        val plain = cipher(Cipher.DECRYPT_MODE, key, iv, aad).doFinal(ct)
        return String(plain, Charsets.UTF_8)
    }

    private fun cipher(mode: Int, key: ByteArray, iv: ByteArray, aad: String): Cipher =
        Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
            updateAAD(aad.toByteArray(Charsets.UTF_8))
        }
}

class PinnedMacTrust(pin: String) : X509TrustManager {
    private val fingerprint = LithusCrypto.pairingBytes(pin)

    fun verify(cert: X509Certificate) {
        cert.checkValidity()
        val actual = MessageDigest.getInstance("SHA-256").digest(cert.encoded)
        if (!MessageDigest.isEqual(fingerprint, actual)) throw CertificateException("Mac certificate pin does not match")
    }

    override fun checkServerTrusted(chain: Array<out X509Certificate>, authType: String) {
        verify(chain.firstOrNull() ?: throw CertificateException("Missing Mac certificate"))
    }

    override fun checkClientTrusted(chain: Array<out X509Certificate>, authType: String) {
        throw CertificateException("Client trust is not supported")
    }

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}
