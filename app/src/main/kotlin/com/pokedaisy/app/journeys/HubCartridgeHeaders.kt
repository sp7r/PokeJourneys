package com.pokedaisy.app.journeys

/** The base versions used by the island builder, checked without relying on file names. */
internal object HubCartridgeHeaders {
    data class Game(val key: String, val name: String, val version: String, val code: String)
    data class Match(val game: Game, val problems: List<String>)

    val games = listOf(
        Game("firered", "FireRed", "English Rev 1", "BPRE"),
        Game("heartgold", "HeartGold", "US", "IPKE"),
        Game("platinum", "Platinum", "US", "CPUE"),
        Game("black", "Black", "English", "IRBO"),
        Game("black2", "Black 2", "English", "IREO"),
    )

    /**
     * Pokémon Stadium 2 (N64), which gives the battles their announcer (tools/hub/announcer/stadium2.js): asked for
     * with the five bases, but not part of the island's own build. Found by its header, in any of the three N64
     * byte orders.
     */
    val n64Games = listOf(
        Game("stadium2", "Stadium 2", "US", "NP3E"),
    )

    /** Every cartridge the island setup asks for: the five bases and Stadium 2. */
    val required = games + n64Games

    /** File extensions an N64 cartridge (Stadium 2) may have; the library doesn't list N64 games, so they're looked for apart. */
    val N64_EXTENSIONS = setOf("z64", "n64", "v64")

    /** An N64 cartridge's first 0x40 bytes in big-endian (.z64) order, from any of the three dump orders; null if not one. */
    fun n64Header(header: ByteArray): ByteArray? {
        if (header.size < 0x40) return null
        val first = ((header[0].toInt() and 0xff) shl 24) or ((header[1].toInt() and 0xff) shl 16) or
            ((header[2].toInt() and 0xff) shl 8) or (header[3].toInt() and 0xff)
        val out = header.copyOf(0x40)
        when (first) {
            0x80371240.toInt() -> {}
            0x37804012 -> for (i in 0 until 0x40 step 2) { out[i] = header[i + 1]; out[i + 1] = header[i] }
            0x40123780 -> for (i in 0 until 0x40 step 4) { out[i] = header[i + 3]; out[i + 1] = header[i + 2]; out[i + 2] = header[i + 1]; out[i + 3] = header[i] }
            else -> return null
        }
        return out
    }

    /** Stadium 2 by its N64 header, with what keeps a copy from being used. */
    fun inspectN64(header: ByteArray): Match? {
        val n64 = n64Header(header) ?: return null
        val title = String(n64, 0x20, 20, Charsets.US_ASCII).trimEnd('\u0000', ' ')
        val code = String(n64, 0x3b, 4, Charsets.US_ASCII)
        if (title != "POKEMON STADIUM 2" && !code.startsWith("NP3")) return null
        val game = n64Games.first { it.key == "stadium2" }
        val shownCode = code.map { if (it in 'A'..'Z' || it in '0'..'9') it else '?' }.joinToString("")
        // The announcer's clips are listed for the US release only; other languages hold other recordings.
        val problems = if (code == game.code) emptyList() else listOf("Code $shownCode: the announcer needs the US release, code ${game.code}.")
        return Match(game, problems)
    }

    fun inspect(header: ByteArray): Match? {
        if (header.size < 0x200) return null
        fun ascii(at: Int, size: Int) = String(header, at, size, Charsets.US_ASCII)
        val gbaCode = ascii(0xac, 4)
        val dsCode = ascii(0x0c, 4)
        val gbaTitle = ascii(0xa0, 12).trimEnd('\u0000', ' ')
        val dsTitle = ascii(0, 12).trimEnd('\u0000', ' ')
        val key = when {
            gbaCode.startsWith("BPR") || gbaCode.startsWith("BPG") || gbaTitle == "POKEMON FIRE" -> "firered"
            dsCode.startsWith("IPK") || dsCode.startsWith("IPG") || dsTitle == "POKEMON HG" -> "heartgold"
            dsCode.startsWith("CPU") || dsTitle == "POKEMON PL" -> "platinum"
            dsCode.startsWith("IRB") || dsCode.startsWith("IRA") || dsTitle == "POKEMON B" -> "black"
            dsCode.startsWith("IRE") || dsCode.startsWith("IRD") || dsTitle == "POKEMON B2" -> "black2"
            else -> return null
        }
        val game = games.first { it.key == key }
        val code = if (key == "firered") gbaCode else dsCode
        val shownCode = code.map { if (it in 'A'..'Z' || it in '0'..'9') it else '?' }.joinToString("")
        val problems = mutableListOf<String>()
        val otherGame = when (code.take(3)) {
            "BPG" -> "LeafGreen"
            "IPG" -> "SoulSilver"
            "IRA" -> "White"
            "IRD" -> "White 2"
            else -> null
        }
        if (otherGame != null) {
            problems += "$otherGame ($shownCode) is not ${game.name}."
        } else {
            if (code != game.code) {
                val region = when (code.lastOrNull()) {
                    'J' -> "Japanese"
                    'D' -> "German"
                    'F' -> "French"
                    'I' -> "Italian"
                    'S' -> "Spanish"
                    'K' -> "Korean"
                    'P' -> "European"
                    'E', 'O' -> "English"
                    else -> "Unknown region"
                }
                problems += "$region ${game.name}: code $shownCode."
                problems += "Needs ${game.version}, code ${game.code}."
            }
            if (key == "firered") {
                val revision = header[0xbc].toInt() and 0xff
                if (revision != 1) problems += "FireRed Rev $revision instead of Rev 1."
            }
        }
        return Match(game, problems)
    }
}
