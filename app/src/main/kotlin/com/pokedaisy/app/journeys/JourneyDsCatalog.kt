package com.pokedaisy.app.journeys

import com.pokedaisy.app.RomIdentity
import java.io.File

/** Recognized DS journeys that need separate cartridge identity and companion support checks ([JourneyDsTitles]). */
internal object JourneyDsCatalog {
    val retail get() = JourneyDsTitles.retail
    const val VARIANT_SUFFIX = JourneyDsTitles.VARIANT_SUFFIX
    val variants get() = JourneyDsTitles.variants
    val playbackCodes get() = JourneyDsTitles.playbackCodes

    fun canPlayWithoutCompanion(rom: File): Boolean =
        RomIdentity.isNds(rom) && RomIdentity.ndsGameCode(rom) in playbackCodes &&
            RomIdentity.sha1(rom).let { it in retail || it in variants }
}
