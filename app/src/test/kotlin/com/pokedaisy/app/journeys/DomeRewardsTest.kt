package com.pokedaisy.app.journeys

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class DomeRewardsTest {
    @get:Rule val folder = TemporaryFolder()
    @Test fun theServersExperienceReplacesTheCardsAndPreservesBothRatings() {
        val root = folder.newFolder()
        val file = File(root, "stadium-rank.json")
        file.writeText(JSONObject().put("rating", 12).put("highestRating", 35).put("winPoints", 19).toString())
        assertEquals(StadiumRank(12, 40, 35), DomeRewards.setExperience(root, 40))
        assertEquals(StadiumRank(12, 40, 35), StadiumRank.read(root))
        assertEquals(StadiumRank(12, 3, 35), DomeRewards.setExperience(root, 3))
        assertFalse(File(root, "stadium-rank.json.tmp").exists())
    }
    @Test fun newTrainersStartAtRatingOneAndMalformedSnapshotsArePreserved() {
        val root = folder.newFolder()
        assertEquals(StadiumRank(1, 5, 1), DomeRewards.setExperience(root, 5))
        val file = File(root, "stadium-rank.json")
        file.writeText("broken snapshot")
        assertTrue(runCatching { DomeRewards.setExperience(root, 6) }.isFailure)
        assertEquals("broken snapshot", file.readText())
    }
}
