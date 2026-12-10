package com.pokedaisy.app.journeys

import android.content.Context
import com.pokedaisy.app.companion.i18n.tr
import org.json.JSONArray
import org.json.JSONObject

/**
 * The server's running events (Events.cs) for the phone's own rewards: a bonus multiplies Battle Dome Experience, and a
 * featured sighting gives the courtyard spotter one more request, paid by the server. Announcements reach the hub with
 * the server's status, and sales with the shop's prices. Read at most once a minute; blocking.
 */
internal object HubEvents {
    @Volatile private var cached: Pair<Long, JSONObject>? = null

    private fun active(context: Context): JSONObject? {
        cached?.takeIf { System.currentTimeMillis() - it.first < 60_000 }?.let { return it.second }
        if (DiscordSignIn.account(context) == null) return null
        val server = JourneyServer.selected(context) ?: return null
        return runCatching { server.get("/api/events") }.getOrNull()?.also { cached = System.currentTimeMillis() to it }
    }

    /** The running bonus's multiplier for Battle Dome Experience, 1 without one. */
    fun bonus(context: Context): Int = (active(context)?.optLong("bonus", 1) ?: 1).toInt().coerceIn(1, 10)

    /** The featured sighting the player hasn't shown yet: (event id, species name, shiny), or null. */
    private fun sighting(context: Context): Triple<Long, String, Boolean>? {
        val events = active(context)?.optJSONArray("events") ?: return null
        for (i in 0 until events.length()) {
            val e = events.getJSONObject(i)
            if (e.optString("type") == "sighting" && !e.optBoolean("claimed") && e.optString("species").isNotBlank())
                return Triple(e.getLong("id"), e.getString("species"), e.optBoolean("shiny"))
        }
        return null
    }

    /**
     * The spotter's featured-sighting pages before its weekly ones, or null when none is running. [follower] is the
     * visible follower's (species number, shiny).
     */
    fun spotter(context: Context, follower: Pair<Int, Boolean>?): List<String>? {
        val (id, species, shiny) = sighting(context) ?: return null
        val wanted = if (shiny) tr("a shiny {0}", species) else species
        val followerName = follower?.let { JourneysBridge.run(context, "species-name", it.first.toString()).output.trim() }
        if (followerName == null || !followerName.equals(species, ignoreCase = true) || (shiny && !follower.second))
            return listOf(tr("Special sighting! Everyone's talking about {0} around the island. Bring one to show me and I'll reward you!", wanted))
        val server = JourneyServer.selected(context) ?: return null
        val reward = runCatching { server.post("/api/events/$id/sighting", JSONObject()) }.getOrElse {
            return listOf(tr("Wow, {0}! But I couldn't write it in the special journal: {1}", wanted, it.message.orEmpty()))
        }
        cached = null
        ServerWallet.refresh(context)
        return listOf(tr("Wow, that's {0}! The special sighting everyone's talking about!", wanted),
            tr("Here's your reward: {0}!", HubRaids.describe(reward)))
    }

    fun pages(list: List<String>): String = JSONArray(list).toString()
}
