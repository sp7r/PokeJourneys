package com.pokedaisy.app.journeys

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.pokedaisy.app.AppStorage
import com.pokedaisy.app.Prefs
import com.pokedaisy.app.RomArchive
import com.pokedaisy.app.RomFolder
import com.pokedaisy.app.StorageAccess
import java.io.File
import kotlin.concurrent.thread

/**
 * Victory Island's first run, one page (HubSetupScreen): the six cartridges it needs (the five it's built from and
 * Stadium 2 for the battles' announcer), found or not. All six: BUILD VICTORY ISLAND. Otherwise it names what's missing (or why a copy doesn't fit) and offers the ROM folder.
 * Then the build's own progress, on the same page.
 */
internal class HubSetup(
    private val activity: ComponentActivity,
    private val onBuild: (Map<String, File>) -> Unit,
) {
    data class Rejected(val file: File, val problems: List<String>)
    data class Cartridges(
        val found: Map<String, File> = emptyMap(),
        val rejected: Map<String, List<Rejected>> = emptyMap(),
    )

    sealed interface Page {
        /** Reading the files' headers: [checked] of [total] so far (0 of 0 while the folders are walked). */
        data class Checking(val checked: Int = 0, val total: Int = 0) : Page
        data object Preparing : Page
        /** The checklist: [Cartridges.found] all six or not, and a note (a folder that couldn't be read). */
        data class Checklist(val cartridges: Cartridges, val note: String = "") : Page {
            val ready get() = HubCartridgeHeaders.required.all { it.key in cartridges.found }
        }
        data class Building(val step: String = "", val progress: Float? = null, val tip: String = "") : Page
        data class Failed(val reason: String) : Page
    }

    var page by mutableStateOf<Page>(Page.Checking())

    private val prefs = Prefs(activity)
    private var awaitingAccess = false
    private var generation = 0

    private val pickFolder = activity.registerForActivityResult(StorageAccess.PickFolder()) { uri ->
        if (uri == null) {
            checkAgain()
        } else {
            val path = StorageAccess.treePath(uri)
            if (path == null) {
                checkAgain("Choose a folder on this phone or its SD card.")
            } else {
                runCatching {
                    activity.contentResolver.takePersistableUriPermission(
                        uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                    )
                }
                if (RomFolder.coveredBy(prefs.romsFolders, path) == null) {
                    prefs.romsFolders = RomFolder.withFolder(prefs.romsFolders, path)
                }
                checkAgain()
            }
        }
    }

    fun show(state: Bundle?) {
        awaitingAccess = state?.getBoolean("hub-setup-access") == true
        checkAgain()
    }

    fun saveState(state: Bundle) {
        state.putBoolean("hub-setup-access", awaitingAccess)
    }

    fun onResume() {
        if (!awaitingAccess) return
        // Older Android versions return a permission result even when the dialog did not pause the activity.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R && !StorageAccess.hasAllFilesAccess(activity)) return
        onPermissionsResult()
    }

    fun onPermissionsResult() {
        if (!awaitingAccess) return
        awaitingAccess = false
        if (StorageAccess.hasAllFilesAccess(activity)) pickFolder.launch(null) else {
            checkAgain("Folder access was not granted. Choose your ROM folder to try again.")
        }
    }

    /** A controller: A the page's main button, Y the ROM folder, B back. True when the key was this page's. */
    fun onKeyUp(key: Int): Boolean {
        val p = page
        when (key) {
            KeyEvent.KEYCODE_BUTTON_A, KeyEvent.KEYCODE_BUTTON_START, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_DPAD_CENTER -> when {
                p is Page.Checklist && p.ready -> build()
                p is Page.Checklist -> chooseFolder()
                p is Page.Failed -> checkAgain()
                else -> return false
            }
            KeyEvent.KEYCODE_BUTTON_Y -> if (p is Page.Checklist) chooseFolder() else return false
            KeyEvent.KEYCODE_BUTTON_X -> if (p is Page.Checklist) checkAgain() else return false
            else -> return false
        }
        return true
    }

    fun checkAgain(extraNote: String = "") {
        val request = ++generation
        page = Page.Checking()
        thread(name = "pokejourneys-hub-scan") {
            var warning = extraNote
            var shownAt = 0L
            val result = runCatching {
                if (prefs.romsFolders.any { File(it).listFiles() == null }) {
                    warning += "\nSome folders could not be read. Choose your ROM folder again to give access."
                }
                readCartridges(activity, prefs) { checked, total ->
                    val now = System.nanoTime()
                    if (checked == total || now - shownAt > 200_000_000L) {
                        shownAt = now
                        activity.runOnUiThread { if (request == generation && page is Page.Checking) page = Page.Checking(checked, total) }
                    }
                }
            }
            activity.runOnUiThread {
                if (request != generation || activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                val note = if (result.isFailure) "Could not check your cartridges. ${result.exceptionOrNull()?.message.orEmpty()}" else warning.trim()
                page = Page.Checklist(result.getOrDefault(Cartridges()), note)
            }
        }
    }

    fun chooseFolder() {
        if (!StorageAccess.hasAllFilesAccess(activity)) {
            awaitingAccess = true
            StorageAccess.requestAllFilesAccess(activity)
        } else pickFolder.launch(null)
    }

    fun build() {
        val list = page as? Page.Checklist ?: return
        if (!list.ready) return
        page = Page.Preparing
        thread(name = "pokejourneys-hub-cartridges") {
            val prepared = runCatching { prepare(activity, list.cartridges.found) }
            activity.runOnUiThread {
                if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                prepared.onSuccess { roms -> page = Page.Building(); onBuild(roms) }
                    .onFailure { checkAgain(it.message ?: "Could not open a cartridge.") }
            }
        }
    }

    companion object {
        /** [onProgress] gets (checked, total) as the headers are read. */
        private fun readCartridges(context: Context, prefs: Prefs, onProgress: (Int, Int) -> Unit = { _, _ -> }): Cartridges {
            val found = linkedMapOf<String, File>()
            val rejected = linkedMapOf<String, MutableList<Rejected>>()
            // Other regions count too: their headers explain a missing base.
            val files = cartridgeFiles(context, prefs)
            for ((i, file) in files.withIndex()) {
                onProgress(i + 1, files.size)
                val header = RomArchive.readAt(file, 0, 0x200) ?: continue
                val match = HubCartridgeHeaders.inspect(header) ?: HubCartridgeHeaders.inspectN64(header) ?: continue
                if (match.problems.isEmpty()) found.putIfAbsent(match.game.key, file) else {
                    rejected.getOrPut(match.game.key) { mutableListOf() } += Rejected(file, match.problems)
                }
            }
            return Cartridges(found, rejected)
        }

        /**
         * The files that may be one of the cartridges: GBA and DS ROMs, archives and N64 dumps, imported or in the linked
         * ROM folders (and a few levels down), hidden ones aside. Walked here rather than taken from the library's scan
         * (RomFolder.scan): the scan's first run after an app update checks every game again, hashing each Pokémon DS
         * ROM whole, which took minutes on a big folder with this page stuck on "Looking for your cartridges". The
         * cartridges need only their headers.
         */
        private fun cartridgeFiles(context: Context, prefs: Prefs): List<File> {
            val imported = File(AppStorage.root(context), "roms").listFiles()?.toList().orEmpty()
            val linked = prefs.romsFolders.map(::File).filter { it.isDirectory }.flatMap { root ->
                root.walkTopDown().maxDepth(6).onEnter { it == root || !it.name.startsWith(".") }.filter { it.isFile }.toList()
            }
            val hidden = prefs.hiddenRoms
            return (imported + linked).filter { it.isFile && maybeCartridge(it) && it.absolutePath !in hidden }
                .distinctBy { RomFolder.canonical(it.path) }
        }

        private fun maybeCartridge(f: File): Boolean {
            if (f.name.startsWith(".")) return false   // macOS's "._" copies beside each file
            val extension = f.extension.lowercase()
            return when (extension) {
                "gba", "agb", "nds", in RomArchive.EXTENSIONS -> f.length() >= 0x200L
                in HubCartridgeHeaders.N64_EXTENSIONS -> f.length() in 0x100000L..0x4000000L
                else -> false
            }
        }

        private fun prepare(context: Context, found: Map<String, File>): Map<String, File> = found.mapValues { (key, file) ->
            val header = RomArchive.readAt(file, 0, 0x200)
            val match = header?.let { HubCartridgeHeaders.inspect(it) ?: HubCartridgeHeaders.inspectN64(it) }
            check(match != null && match.game.key == key && match.problems.isEmpty()) { "Check this cartridge again: ${file.name}" }
            // Each base has its own cache so RomArchive's three-file limit cannot evict another base during the build.
            RomArchive.playable(file, File(context.cacheDir, "hub-cartridges/$key"))
                ?: error("Could not unpack ${file.name}. Check the archive and free space.")
        }

        fun findRoms(context: Context, prefs: Prefs): Map<String, File> = prepare(context, readCartridges(context, prefs).found)
    }
}
