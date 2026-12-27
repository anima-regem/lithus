package com.lithus.app

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RemoteCommandTest {
    private fun parse(type: String, id: String = "n1", text: String? = null) =
        RemoteCommand.parse(JSONObject().put("type", type).put("requestId", "r1").put("id", id).put("text", text))

    @Test
    fun parsesReplyAndDecline() {
        assertEquals(RemoteCommand.Reply("r1", "n1", "On my way"), parse("reply", text = "On my way"))
        assertEquals(RemoteCommand.Decline("r1", "n1"), parse("decline"))
    }

    @Test
    fun reportsWhyACommandFailed() {
        val locked = CommandResult.LOCKED.toMessage("r1")
        assertEquals(false, locked.getBoolean("ok"))
        assertEquals("locked", locked.getString("reason"))
        assertEquals(true, CommandResult.OK.toMessage("r1").getBoolean("ok"))
        assertEquals(false, CommandResult.OK.toMessage("r1").has("reason"))
    }

    @Test
    fun rejectsBlankOversizedAndUnknownCommands() {
        assertNull(parse("reply", text = " "))
        assertNull(parse("reply"))
        assertNull(parse("reply", text = "a".repeat(RemoteCommand.MAX_REPLY_LENGTH + 1)))
        assertNull(parse("decline", id = ""))
        assertNull(parse("answer"))
        assertNull(parse("pong"))
    }
}
