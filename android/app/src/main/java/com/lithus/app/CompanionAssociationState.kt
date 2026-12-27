package com.lithus.app

internal enum class CompanionAssociationState {
    NOT_REQUIRED, UNAVAILABLE, ASSOCIATED, AWAITING_APPROVAL, CONNECT_FIRST, READY
}

internal fun companionAssociationState(
    required: Boolean,
    available: Boolean,
    associated: Boolean,
    requesting: Boolean,
    connected: Boolean,
): CompanionAssociationState = when {
    !required -> CompanionAssociationState.NOT_REQUIRED
    !available -> CompanionAssociationState.UNAVAILABLE
    associated -> CompanionAssociationState.ASSOCIATED
    requesting -> CompanionAssociationState.AWAITING_APPROVAL
    !connected -> CompanionAssociationState.CONNECT_FIRST
    else -> CompanionAssociationState.READY
}
