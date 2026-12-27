package com.lithus.app

import org.json.JSONObject

enum class CommandResult(private val reason: String? = null) {
    OK,
    FAILED,
    LOCKED("locked"),
    GONE("gone");

    fun toMessage(requestId: String): JSONObject =
        JSONObject().put("type", "result").put("requestId", requestId).put("ok", this == OK).put("reason", reason)
}

/** An action requested by the Mac, read only from decrypted frames. */
sealed interface RemoteCommand {
    val requestId: String
    val id: String

    data class Reply(override val requestId: String, override val id: String, val text: String) : RemoteCommand

    data class Decline(override val requestId: String, override val id: String) : RemoteCommand

    companion object {
        const val MAX_REPLY_LENGTH = 1000

        fun parse(message: JSONObject): RemoteCommand? {
            val requestId = message.optString("requestId")
            val id = message.optString("id")
            if (requestId.isEmpty() || id.isEmpty()) return null
            return when (message.optString("type")) {
                "reply" -> message.optString("text")
                    .takeIf { it.isNotBlank() && it.length <= MAX_REPLY_LENGTH }
                    ?.let { Reply(requestId, id, it) }
                "decline" -> Decline(requestId, id)
                else -> null
            }
        }
    }
}
