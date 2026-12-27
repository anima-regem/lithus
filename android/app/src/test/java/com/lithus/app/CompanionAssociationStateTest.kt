package com.lithus.app

import org.junit.Assert.assertEquals
import org.junit.Test

class CompanionAssociationStateTest {
    @Test
    fun requiresAnEncryptedConnectionBeforeOfferingAssociation() {
        assertEquals(CompanionAssociationState.CONNECT_FIRST, state(connected = false))
        assertEquals(CompanionAssociationState.READY, state(connected = true))
    }

    @Test
    fun distinguishesPendingApprovalFromAnActiveAssociation() {
        assertEquals(CompanionAssociationState.AWAITING_APPROVAL, state(requesting = true))
        assertEquals(CompanionAssociationState.ASSOCIATED, state(associated = true, requesting = true))
        assertEquals(CompanionAssociationState.ASSOCIATED, state(associated = true, connected = false))
    }

    @Test
    fun supportsOlderAndroidAndReportsMissingDeviceSupport() {
        assertEquals(CompanionAssociationState.NOT_REQUIRED, state(required = false, available = false))
        assertEquals(CompanionAssociationState.UNAVAILABLE, state(available = false))
    }

    private fun state(
        required: Boolean = true,
        available: Boolean = true,
        associated: Boolean = false,
        requesting: Boolean = false,
        connected: Boolean = true,
    ) = companionAssociationState(required, available, associated, requesting, connected)
}
