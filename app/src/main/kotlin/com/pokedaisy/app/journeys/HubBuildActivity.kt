package com.pokedaisy.app.journeys

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import com.pokedaisy.app.Prefs
import java.io.File
import kotlin.concurrent.thread

/**
 * First run of the hub: builds Victory Island's data (the island, its rooms, the game interfaces) from the player's own
 * cartridges, with the same scripts the PC uses (tools/hub, in the APK as assets under hub-build/) run by QuickJS
 * (libqjs.so) and apicula (libapicula.so). Nothing from the games ships with the app. Needs FireRed (Rev 1),
 * HeartGold, Platinum, Black and Black 2 in the library; guides the player through setup. Opens the hub when done.
 * Pokémon Stadium 2 (N64, US) is needed too: its announcer's clips are exported for the battles.
 */
class HubBuildActivity : ComponentActivity() {

    private lateinit var setup: HubSetup
    @Volatile private var running = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // a sleeping screen would let Android pause the build
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setup = HubSetup(this, ::start)
        // A newer release first, as the island asks when it connects: a setup that can't finish (1.8.7's cartridge
        // check took minutes after an update) never reached the island's own check, so it couldn't offer the fix.
        if (savedInstanceState == null) thread(name = "pokejourneys-update-check") {
            if (runCatching { UpdateRequiredActivity.needed() }.getOrDefault(false)) UpdateRequiredActivity.open(this)
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (!running) finish() }
        })
        setContent {
            com.pokedaisy.app.companion.ui.theme.AppTheme {
                val m = com.pokedaisy.app.companion.ui.rememberGbaTextMetrics()
                val small = com.pokedaisy.app.companion.ui.rememberGbaTextMetrics(textScale = 1f)
                HubSetupScreen(setup, m, small) { if (!running) finish() }
            }
        }
        setup.show(savedInstanceState)
    }

    override fun onResume() { super.onResume(); if (::setup.isInitialized) setup.onResume() }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        setup.onPermissionsResult()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        setup.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    // A builds (or chooses the ROM folder when one is missing), Y the ROM folder, X checks again; B is back.
    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
        if (!running && setup.onKeyUp(keyCode)) return true
        return super.onKeyUp(keyCode, event)
    }

    private fun start(roms: Map<String, File>) {
        if (running) return
        val prefs = Prefs(this)
        setup.page = HubSetup.Page.Building(step = "Getting ready…")
        running = true
        thread(name = "pokejourneys-hub-build") {
            // the hub's trainer card is drawn from PokeDaisy's FireRed art, which is otherwise only scanned when FireRed is played
            com.pokedaisy.app.companion.data.RomArt.prefetch(filesDir, "hub-firered", roms.getValue("firered"))
            val ok = runCatching { build(roms) }.onFailure { Log.e(TAG, "hub build failed", it) }
            running = false
            runOnUiThread {
                if (ok.getOrNull() == true && ready(this)) {
                    HubActivity.open(this, prefs); finish()
                } else {
                    setup.page = HubSetup.Page.Failed((ok.exceptionOrNull()?.message ?: lastLine).take(200))
                }
            }
        }
    }

    @Volatile private var lastLine = ""

    /**
     * Runs hub-build.js and, at the same time, the rooms (HubRooms, much faster here than in the phone's JavaScript
     * engine) and the music (HubMusic); true when all finished. hub-build.js's "STEP i/n name" lines move the bar.
     * build.json is written last.
     */
    private fun build(roms: Map<String, File>): Boolean {
        val tools = File(filesDir, "hub-build")
        tools.deleteRecursively()
        copyAssets("hub-build", tools)
        val work = File(cacheDir, "hub-build-work")
        val lib = applicationInfo.nativeLibraryDir
        val data = HubActivity.dataDir(this)
        File(data, "build.json").delete()
        var roomsError: Throwable? = null
        val rooms = thread(name = "pokejourneys-hub-rooms") {
            runCatching {
                HubRooms.build(roms, File(tools, "tools/hub/build/rooms.json"), File(tools, "tools/hub/victory/heights.js"),
                    File(lib, "libapicula.so"), data, File(cacheDir, "hub-rooms-work")) { Log.i(TAG, "hub rooms: $it") }
            }.onFailure { roomsError = it; Log.e(TAG, "hub rooms failed", it) }
        }
        var musicError: Throwable? = null
        val music = thread(name = "pokejourneys-hub-music") {
            runCatching { HubMusic.build(roms, data) { Log.i(TAG, "hub music: $it") } }
                .onFailure { musicError = it; Log.e(TAG, "hub music failed", it) }
        }
        // Stadium 2's announcer. If its export fails the island is still built, and battles are just quiet.
        val announcer = roms["stadium2"]?.let { rom ->
            thread(name = "pokejourneys-hub-announcer") {
                runCatching { runAnnouncer(tools, lib, rom, data) }.onFailure { Log.e(TAG, "hub announcer failed", it) }
            }
        }
        val scripts = runScripts(tools, lib, data, work, roms.filterKeys { key -> HubCartridgeHeaders.n64Games.none { it.key == key } })
        rooms.join(); music.join(); announcer?.join()
        roomsError?.let { throw it }
        musicError?.let { throw it }
        if (!scripts) return false
        File(data, "build.json").writeText("{\"version\":$BUILD_VERSION,\"built\":\"${java.time.Instant.now()}\"}\n")
        return true
    }

    private fun runScripts(tools: File, lib: String, data: File, work: File, roms: Map<String, File>): Boolean {
        val command = mutableListOf(
            File(lib, "libqjs.so").path, File(tools, "tools/hub/qjs/node.mjs").path, File(tools, "tools/hub/build/hub-build.js").path,
            "--apicula", File(lib, "libapicula.so").path, "--data", data.path, "--work", work.path, "--app-rooms", "1"
        )
        for ((game, file) in roms) command += listOf("--$game", file.path)
        val process = ProcessBuilder(command).directory(tools).redirectErrorStream(true)
            .also { it.environment()["TMPDIR"] = cacheDir.path }.start()
        process.outputStream.close()
        process.inputStream.bufferedReader().forEachLine { line ->
            Log.i(TAG, "hub build: $line")
            lastLine = line
            val step = STEP.find(line)
            if (step != null) {
                val (i, n, name) = step.destructured
                runOnUiThread {
                    val building = setup.page as? HubSetup.Page.Building ?: HubSetup.Page.Building()
                    setup.page = building.copy(step = (STEP_NAMES[name] ?: name) + "…  Step $i of $n", progress = (i.toInt() - 1) / n.toFloat())
                    if (i == "1") showTips()
                }
            }
        }
        return process.waitFor() == 0
    }

    /** Stadium 2's announcer clips into data/announcer (tools/hub/announcer/stadium2.js under QuickJS). */
    private fun runAnnouncer(tools: File, lib: String, rom: File, data: File) {
        val command = listOf(File(lib, "libqjs.so").path, File(tools, "tools/hub/qjs/node.mjs").path,
            File(tools, "tools/hub/announcer/stadium2.js").path, "--rom", rom.path, "--out", File(data, "announcer").path)
        val process = ProcessBuilder(command).directory(tools).redirectErrorStream(true).start()
        process.outputStream.close()
        process.inputStream.bufferedReader().forEachLine { Log.i(TAG, "hub announcer: $it") }
        check(process.waitFor() == 0) { "the announcer's export stopped" }
    }

    private val tipHandler = android.os.Handler(android.os.Looper.getMainLooper())

    /** A fun fact or trainer tip under the progress, a new one every few seconds while the build runs. */
    private fun showTips() {
        var next = TIPS.indices.random()
        val show = object : Runnable {
            override fun run() {
                if (!running || isFinishing) return
                (setup.page as? HubSetup.Page.Building)?.let { setup.page = it.copy(tip = TIPS[next % TIPS.size]) }
                next++
                tipHandler.postDelayed(this, 6000)
            }
        }
        show.run()
    }

    private fun copyAssets(path: String, to: File) {
        val children = assets.list(path).orEmpty()
        if (children.isEmpty()) { to.parentFile?.mkdirs(); assets.open(path).use { input -> to.outputStream().use { input.copyTo(it) } }; return }
        to.mkdirs()
        for (child in children) copyAssets("$path/$child", File(to, child))
    }

    companion object {
        private const val TAG = "pokejourneys"
        /** tools/hub/build/hub-build.js VERSION: a phone whose data is older builds again. */
        const val BUILD_VERSION = 7
        private val STEP = Regex("^STEP (\\d+)/(\\d+) (\\S+)")
        private val STEP_NAMES = mapOf(
            "extract" to "Unpacking the DS cartridges", "firered-ui" to "Painting FireRed's menus", "battle-ui" to "Setting up the battle screen",
            "naming" to "Borrowing Platinum's keyboard", "captain" to "Hiring the ferry captain", "backdrops" to "Hanging battle backdrops",
            "island" to "Raising Victory Island", "frames" to "Waking up the townsfolk", "rooms-platinum" to "Furnishing Platinum's rooms",
            "rooms-heartgold" to "Furnishing HeartGold's rooms", "rooms-black2" to "Furnishing Black 2's rooms", "finish" to "Final touches"
        )
        /** One short line each, under the build's progress. */
        private val TIPS = listOf(
            "FireRed and LeafGreen remade the first Pokémon games in 2004.",
            "FireRed's Sevii Islands lie south of Kanto, past Cinnabar.",
            "In HeartGold, any Pokémon can follow you around.",
            "HeartGold has two whole regions: Johto, then Kanto.",
            "The Pokéwalker let you take a Pokémon on a real walk.",
            "Giratina waits in Platinum's Distortion World.",
            "Platinum brought the Battle Frontier to Sinnoh.",
            "Unova is based on New York City and its surroundings.",
            "Black and White showed only new Pokémon until the story ended.",
            "Black 2 and White 2 were the series' first direct sequels.",
            "Black 2's Pokéstar Studios let you star in your own movies.",
            "Trainer tip: a Pokémon low on HP is easier to catch.",
            "Trainer tip: sleep or paralysis makes a catch more likely.",
            "Trainer tip: Electric moves can't touch Ground types.",
            "Trainer tip: Normal and Ghost moves can't hit each other.",
            "Trainer tip: a super effective move does double damage.",
            "Victory Island is built from the cartridges you own."
        )

        /** Whether the hub data on the device was built by this version of the build. */
        fun ready(context: Context): Boolean = runCatching {
            Regex("\"version\":(\\d+)").find(File(HubActivity.dataDir(context), "build.json").readText())?.groupValues?.get(1)?.toInt() == BUILD_VERSION
        }.getOrDefault(false)

        /** The five header versions, with archives opened as files for the builder. */
        fun findRoms(context: Context, prefs: Prefs): Map<String, File> = HubSetup.findRoms(context, prefs)

        fun open(from: Activity) = from.startActivity(Intent(from, HubBuildActivity::class.java))
    }
}
