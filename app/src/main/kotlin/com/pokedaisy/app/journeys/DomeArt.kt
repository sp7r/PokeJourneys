package com.pokedaisy.app.journeys

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.pokedaisy.app.companion.data.MonArt
import com.pokedaisy.app.companion.data.NdsArt
import com.pokedaisy.app.companion.data.RomArt
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Battle pictures: the Generation 9 Pack's battle sprites bundled in the app (assets/battlers, by the same names as the
 * follower sheets, drawn at their original size: the pack stores them doubled), then the player's own local art, then
 * follower frames; nothing is downloaded.
 */
internal class DomeArt(private val context: Context) {
    private val cache = ConcurrentHashMap<String, ByteArray>()
    private val dsArt = DsBattleArt(context)

    fun picture(species: Int, back: Boolean, shiny: Boolean, sprite: String): ByteArray? {
        val key = "$species/$back/$shiny/$sprite"
        cache[key]?.let { return it }
        battler(back, shiny, sprite)?.let { image ->
            cache[key] = image
            return image
        }
        if (species !in 1..807) return null
        if (!shiny) MonArt.load(context.filesDir, species)?.let { mon ->
            val image = RomArt.sprite(if (back) mon.back else mon.front, RomArt.palette(mon.pal), 64, 64).png()
            cache[key] = image
            return image
        }
        dsArt.picture(species, back, shiny)?.let { image ->
            cache[key] = image
            return image
        }
        if (sprite.matches(Regex("[A-Za-z0-9]+"))) {
            val root = File(HubActivity.dataDir(context), "followers")
            val folders = if (shiny) listOf("Followers shiny", "Followers") else listOf("Followers")
            for (folder in folders) {
                val file = File(root, "$folder/$sprite.png")
                val sheet = if (file.isFile) BitmapFactory.decodeFile(file.path) else null
                if (sheet != null) {
                    try {
                        val cell = sheet.width / 4
                        val row = if (back) 3 else 0
                        val frame = Bitmap.createBitmap(sheet, 0, row * cell, cell, cell)
                        val bytes = ByteArrayOutputStream().also { frame.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
                        if (frame !== sheet) frame.recycle()
                        cache[key] = bytes
                        return bytes
                    } finally { sheet.recycle() }
                }
            }
        }
        for (dir in listOf(NdsArt.BLACK2_ICONS, NdsArt.BLACK_ICONS, NdsArt.HEARTGOLD_ICONS, NdsArt.PLATINUM_ICONS)) {
            val file = File(RomArt.dir(context.filesDir), "$dir/$species.png")
            if (file.isFile) return file.readBytes().also { cache[key] = it }
        }
        return null
    }

    private fun battler(back: Boolean, shiny: Boolean, sprite: String): ByteArray? {
        if (!sprite.matches(Regex("[A-Za-z0-9_]+"))) return null
        val view = if (back) "Back" else "Front"
        for (folder in if (shiny) listOf("$view shiny", view) else listOf(view)) {
            val sheet = runCatching { context.assets.open("battlers/$folder/$sprite.png").use { BitmapFactory.decodeStream(it) } }.getOrNull() ?: continue
            val image = if (sheet.width >= 160) Bitmap.createScaledBitmap(sheet, sheet.width / 2, sheet.height / 2, false) else sheet
            val bytes = ByteArrayOutputStream().also { image.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
            if (image !== sheet) image.recycle()
            sheet.recycle()
            return bytes
        }
        return null
    }
}
