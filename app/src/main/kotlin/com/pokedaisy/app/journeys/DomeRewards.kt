package com.pokedaisy.app.journeys

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Experience is the server's: wins against the computer (ServerBattles.cs, times a bonus event's multiplier) count
 * there, and the card shows its total. Every playlist's Rating and peak Rating in the same file are preserved.
 */
internal object DomeRewards {
    /** The server's Experience (GET /api/me) onto the account's stadium-rank.json. Blocking. */
    @Synchronized
    fun syncExperience(context: Context) {
        val server = JourneyServer.selected(context) ?: return
        val experience = server.get("/api/me").optInt("experience", -1).takeIf { it >= 0 } ?: return
        setExperience(File(context.filesDir, "accounts/${DiscordSignIn.accountId(context.filesDir)}"), experience)
    }

    /** [experience] as the account's Experience in [accountDir]/stadium-rank.json, keeping the rest of the file. */
    @Synchronized
    fun setExperience(accountDir: File, experience: Int): StadiumRank {
        require(experience >= 0)
        val file = File(accountDir, "stadium-rank.json")
        val data = if (file.isFile) JSONObject(file.readText()) else JSONObject()
        val before = StadiumRank.fromJson(data)
        val after = before.copy(winPoints = experience)
        if (before == after && file.isFile) return after
        StadiumRank.toJson(after, data)
        accountDir.mkdirs()
        val temporary = File(accountDir, "stadium-rank.json.tmp")
        try {
            FileOutputStream(temporary).use { out -> out.write(data.toString().toByteArray()); out.fd.sync() }
            try {
                Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            } catch (_: AtomicMoveNotSupportedException) {
                Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
            }
        } finally { temporary.delete() }
        return after
    }
}
