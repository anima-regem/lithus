package com.lithus.app

import java.util.UUID

/** Maps the opaque IDs sent to the Mac onto notifications that can be replied to or declined. */
class ActionRegistry(
    private val limit: Int = 200,
    private val newId: () -> String = { UUID.randomUUID().toString() },
) {
    data class Target(val key: String, val identity: String, val call: Boolean)

    data class Registration(val id: String, val added: Boolean, val replaced: List<String>)

    private val targets = LinkedHashMap<String, Target>()

    fun register(key: String, identity: String, call: Boolean): Registration {
        val target = Target(key, identity, call)
        targets.entries.firstOrNull { it.value == target }?.let { return Registration(it.key, false, emptyList()) }
        val replaced = remove(key).toMutableList()
        val id = newId()
        targets[id] = target
        while (targets.size > limit) {
            val oldest = targets.keys.first()
            targets.remove(oldest)
            replaced.add(oldest)
        }
        return Registration(id, true, replaced)
    }

    fun find(id: String): Target? = targets[id]

    fun find(key: String, call: Boolean): Boolean = targets.values.any { it.key == key && it.call == call }

    fun remove(key: String): List<String> {
        val ids = targets.filterValues { it.key == key }.keys.toList()
        ids.forEach(targets::remove)
        return ids
    }
}
