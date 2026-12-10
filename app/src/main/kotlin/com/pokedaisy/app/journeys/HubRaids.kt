package com.pokedaisy.app.journeys

import android.content.Context
import com.pokedaisy.app.companion.i18n.tr
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * The raid captain on the server's side (Raids.cs): what's running, the ball a win earns until the boss is caught, and
 * the Raid Crystals after that. The server puts a caught or raised boss into the player's Vault itself; the Vault sync
 * then brings it to the phone. The battles are played on the server and drawn by the hub (raid.gd opens its battle
 * screen). All calls are blocking.
 */
internal object HubRaids {
    private fun server(context: Context): JourneyServer.Connection =
        JourneyServer.selected(context) ?: error(tr("Choose a server in Settings to join raids."))

    /** The hub's raid.gd asks: { raid } (null when none runs) or { error }. Also after a battle, for a win's rewards. */
    fun status(context: Context): String = runCatching {
        server(context).get("/api/raids").toString().also { runCatching { ServerWallet.refresh(context) } }
    }.getOrElse { JSONObject().put("error", it.message ?: tr("Can't reach the server.")).toString() }

    /** The ball a win earned: pages for the hub ({ pages } or { error }). */
    fun catch(context: Context, id: Long): String = runCatching {
        val answer = server(context).post("/api/raids/$id/catch", JSONObject().put("requestId", UUID.randomUUID().toString()))
        val species = answer.optString("species")
        val pages = if (answer.optBoolean("caught")) {
            ServerVault.sync(context)
            listOf(tr("Gotcha! {0} was caught!", species),
                tr("It's in your Vault. Each win against it from now on earns a Raid Crystal, which raises one of its IVs."))
        } else listOf(tr("Oh no! {0} broke free and fled back to its lair.", species), tr("Win another battle for another try!"))
        JSONObject().put("pages", JSONArray(pages)).toString()
    }.getOrElse { JSONObject().put("error", it.message ?: tr("Can't reach the server.")).toString() }

    /** A Raid Crystal on IV [stat] (0 HP ... 5 Sp. Def) of the caught boss: pages for the hub ({ pages } or { error }). */
    fun boost(context: Context, id: Long, stat: Int): String = runCatching {
        val answer = server(context).post("/api/raids/$id/boost",
            JSONObject().put("stat", stat).put("requestId", UUID.randomUUID().toString()))
        ServerVault.sync(context)
        val name = answer.optJSONObject("raid")?.optString("species").orEmpty()
        JSONObject().put("pages", JSONArray(listOf(
            tr("The crystal glows! {0}'s {1} rose to {2}.", name, answer.optString("stat"), answer.optInt("value"))))).toString()
    }.getOrElse { JSONObject().put("error", it.message ?: tr("Can't reach the server.")).toString() }

    /** "¥500, 3 BP, 2 × Potion" from a reward's { money, battlePoints, items } (also the courtyard sighting's, HubEvents). */
    fun describe(reward: JSONObject): String {
        val parts = mutableListOf<String>()
        val money = reward.optLong("money")
        if (money > 0) parts += "¥$money"
        val points = reward.optLong("battlePoints")
        if (points > 0) parts += "$points BP"
        reward.optJSONObject("items")?.let { items ->
            for (key in items.keys()) parts += "${items.getLong(key)} × ${itemName(key)}"
        }
        return parts.joinToString(", ").ifEmpty { tr("nothing this time") }
    }

    private fun itemName(key: String): String = key.substringAfter(':').split(' ').joinToString(" ") { word ->
        word.replaceFirstChar { it.uppercase() }
    }.let { if (key.startsWith("tm:")) "TM" else it }
}
