package com.pokedaisy.app.journeys

import android.content.Context
import java.io.File

/**
 * Pokémon Stadium 2's announcer in the hub's battles. The hub build exports the clips from the player's own
 * cartridge into hub-data/announcer (HubBuildActivity, tools/hub/announcer/stadium2.js); the Godot battle screen
 * (scripts/battle/announcer.gd) and the Battle Dome's WebView (tools/battle/announcer.mjs) play them.
 * SETTINGS > JOURNEYS > ANNOUNCER sets how loud, or OFF.
 */
object HubAnnouncer {
    private const val PREFS = "journeys-announcer"
    /** The choices ANNOUNCER offers, as percentages; 0 is OFF. */
    val LEVELS = listOf(0, 25, 50, 75, 100)

    // Settings lives in the main process; the island reads the same value in its own process.
    @Suppress("DEPRECATION")
    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_MULTI_PROCESS)

    /** 0 (off) to 100; full volume until the player changes it. */
    fun volume(context: Context): Int = prefs(context).getInt("volume", 100).coerceIn(0, 100)

    fun setVolume(context: Context, percent: Int) {
        prefs(context).edit().putInt("volume", percent.coerceIn(0, 100)).apply()
    }

    fun label(percent: Int): String = if (percent <= 0) "OFF" else "$percent%"

    /** Whether the hub build found a Stadium 2 cartridge and exported its announcer. */
    fun available(context: Context): Boolean = File(HubActivity.dataDir(context), "announcer/announcer.json").isFile
}
