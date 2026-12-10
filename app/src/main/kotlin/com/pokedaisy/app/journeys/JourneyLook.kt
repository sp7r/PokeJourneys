package com.pokedaisy.app.journeys

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.pokedaisy.app.Prefs
import com.pokedaisy.app.RomIdentity
import com.pokedaisy.app.companion.PlayerLookSession
import com.pokedaisy.app.companion.data.LookChar
import com.pokedaisy.app.companion.data.PlayerLook
import com.pokedaisy.app.companion.data.PlayerLookAssets
import java.io.File

/**
 * PLAYER LOOK's "the trainer made on Victory Island" ([CreatorLook.PICK]) in a running game, beside PokeDaisy's own
 * looks ([PlayerLookSession]): built from the session's scan for a GBA game ([fromCatalog]), by [CreatorLookDs] for a
 * DS game and by [CreatorLookGb] for a Game Boy game. While it's picked and built, it goes to the engine in place of
 * the session's patch; otherwise the session's passes through. Main thread.
 */
internal class JourneyLook(
    private val context: Context,
    private val prefs: Prefs,
    private val toEngine: (PlayerLook.Patch?) -> Unit,
) {
    private enum class Kind { NONE, GBA, DS, GB }

    private val main = Handler(Looper.getMainLooper())
    private var generation = 0
    private var key: String? = null
    private var kind = Kind.NONE
    private var female: Boolean? = null
    private var patches: Map<Boolean, PlayerLook.Patch> = emptyMap()
    private var sessionPatch: PlayerLook.Patch? = null

    /** The creator's look is built for this game (so PLAYER LOOK offers it). */
    var offered by mutableStateOf(false)
        private set

    /** The creator's look is the pick and on. */
    val picked get() = CreatorLook.worn.value

    /** A game loaded: forget the last one's looks and build this one's (off the UI thread). [fresh]: a new journey. */
    fun load(rom: File, romKey: String, gba: Boolean, fresh: Boolean, initialFemale: Boolean?) {
        val gen = ++generation
        key = romKey
        female = initialFemale
        patches = emptyMap()
        offered = false
        CreatorLook.worn.value = false
        kind = when {
            gba -> Kind.GBA
            CreatorLookDs.codeOf(rom) != null -> Kind.DS
            RomIdentity.isGameBoy(rom) -> Kind.GB
            else -> Kind.NONE
        }
        when (kind) {
            Kind.DS -> build(gen, "DS") {
                listOf(false, true).mapNotNull { f -> CreatorLookDs.build(context, rom, f)?.let { f to it } }.toMap()
            }
            Kind.GB -> build(gen, "GB", onEmpty = { IntroSkipGb.cancel() }) {
                CreatorLookGb.build(context, rom, fresh)?.let { mapOf(false to it) }.orEmpty()
            }
            else -> push()
        }
    }

    /** A GBA game's scan from the session ([PlayerLookSession.onCatalog]): the creator's look by gender, built from it. */
    fun fromCatalog(catalog: PlayerLookAssets.Catalog?) {
        if (kind != Kind.GBA || catalog == null) return
        build(generation, "GBA") {
            listOf(false, true).mapNotNull { f ->
                runCatching { CreatorLook.build(context, catalog.scan, LookChar.of(catalog.engine, f), catalog.known) }
                    .onFailure { Log.w("pokedaisy", "player look: creator look failed", it) }.getOrNull()?.let { f to it }
            }.toMap()
        }
    }

    /** The session's own patch: passed on unless the creator's look is worn. */
    fun fromSession(patch: PlayerLook.Patch?) {
        sessionPatch = patch
        push()
    }

    /** The game's own gender read (-1 = not yet): a new game picks one in its intro. */
    fun observe(gender: Int) {
        if (gender !in 0..1 || female == (gender == 1)) return
        female = gender == 1
        push()
    }

    /** PLAYER LOOK picked on the companion: the creator's look, or one of the session's. */
    fun select(look: String?, session: PlayerLookSession) {
        val currentKey = key ?: return
        if (look == CreatorLook.PICK) {
            if (!offered) return
            prefs.setPlayerLookFor(currentKey, look)
            session.apply()
            push()
            return
        }
        if (prefs.playerLookFor(currentKey) == CreatorLook.PICK) prefs.setPlayerLookFor(currentKey, null)
        session.select(look)
        push()
    }

    fun clear() {
        ++generation
        key = null
        kind = Kind.NONE
        female = null
        patches = emptyMap()
        sessionPatch = null
        offered = false
        CreatorLook.worn.value = false
    }

    private fun build(gen: Int, what: String, onEmpty: () -> Unit = {}, make: () -> Map<Boolean, PlayerLook.Patch>) {
        Thread({
            val built = runCatching(make).onFailure { Log.w("pokedaisy", "player look ($what): creator look failed", it) }.getOrDefault(emptyMap())
            main.post {
                if (gen != generation) return@post
                patches = built
                offered = built.isNotEmpty()
                if (built.isEmpty()) onEmpty()
                push()
            }
        }, "player-look-journey").apply { isDaemon = true; start() }
    }

    private fun push() {
        val wanted = key?.let { prefs.playerLookFor(it) } == CreatorLook.PICK
        val patch = if (!wanted) null else if (kind == Kind.GB) patches[false] else female?.let { patches[it] }
        // A DS game's gender isn't read until its intro: the pick holds until then.
        CreatorLook.worn.value = patch != null || (wanted && kind == Kind.DS && female == null && offered)
        toEngine(if (wanted && kind != Kind.GBA) patch else patch ?: sessionPatch)
    }
}
