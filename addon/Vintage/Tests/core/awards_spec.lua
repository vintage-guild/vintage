-- Core.Awards: RCLootCouncil's loot history as the export's awards (loot-council plan, Part A).
local Load = dofile("Tests/support/load.lua")

local START = 1793052300
local NOW = START + 4 * 3600

local Awards

before_each(function()
	Awards = Load.files(Load.CORE).Core.Awards
end)

local function member(name)
	return { name = name, group = 1, online = true }
end

--- A session with one snapshot of these raiders at START, and these recorded drops.
local function session(names, loot)
	local members = {}
	for index, name in ipairs(names) do
		members[index] = member(name)
	end
	return { attendance = { { at = START, label = "start", members = members } }, loot = loot or {} }
end

--- An RCLootCouncil history entry, as LootHistory:OnHistoryReceived stores it.
local function entry(itemId, at, fields)
	local out = {
		lootWon = string.format("|cffa335ee|Hitem:%d::::::::60:::::::::|h[Item %d]|h|r", itemId, itemId),
		id = string.format("%d-%d", at, itemId % 97),
		date = "2026/10/31",
		time = "21:14:07",
		instance = "Molten Core-40 Player",
		boss = "Lucifron",
		votes = 2,
		response = "Mainspec/Need",
		responseID = 1,
		isAwardReason = false,
		class = "WARRIOR",
	}
	for key, value in pairs(fields or {}) do
		out[key] = value
	end
	return out
end

local function awardsOf(names, history, loot, extra)
	local context = { session = session(names, loot), history = history, unknownBoss = "Unknown" }
	for key, value in pairs(extra or {}) do
		context[key] = value
	end
	return Awards.FromRCLootCouncil(context)
end

describe("Core.Awards.FromRCLootCouncil", function()
	it("turns this raid's history entries into awards, oldest first", function()
		local awards = awardsOf({ "Aeryn", "Brann" }, {
			Brann = { entry(17011, START + 900, { response = "Offspec/Greed", responseID = 2, votes = 0 }) },
			Aeryn = { entry(16800, START + 600, { note = "Upgrade over my boots" }) },
		})
		assert.are.equal(2, #awards)
		assert.are.same({
			itemId = 16800,
			winner = "Aeryn",
			at = START + 600,
			source = "rclc",
			ref = string.format("%d-%d", START + 600, 16800 % 97),
			verified = false,
			response = "Mainspec/Need",
			responseId = "1",
			votes = 2,
			note = "Upgrade over my boots",
			boss = "Lucifron",
		}, awards[1])
		assert.are.equal("Brann", awards[2].winner)
		assert.are.equal("2", awards[2].responseId)
		assert.are.equal(0, awards[2].votes)
	end)

	it("verifies an award against a recorded drop, one drop per award", function()
		local awards = awardsOf({ "Aeryn", "Brann" }, {
			Aeryn = { entry(16800, START + 600) },
			Brann = { entry(16800, START + 700), entry(17011, START + 800) },
		}, {
			-- RCLootCouncil's trade flow: the leader looted it, so the looter isn't the winner.
			{ itemId = 16800, looter = "Cyra", at = START + 500 },
		})
		assert.is_true(awards[1].verified)
		assert.is_false(awards[2].verified) -- the second 16800 has no drop of its own
		assert.is_false(awards[3].verified) -- 17011 never dropped as far as the game saw
	end)

	it("counts a stack as that many drops", function()
		local awards = awardsOf({ "Aeryn" }, {
			Aeryn = { entry(17011, START + 600), entry(17011, START + 601) },
		}, { { itemId = 17011, looter = "Aeryn", at = START + 500, count = 2 } })
		assert.is_true(awards[1].verified)
		assert.is_true(awards[2].verified)
	end)

	it("keeps only this raid's window: its first record to its last, with some grace", function()
		local awards = awardsOf({ "Aeryn" }, {
			Aeryn = {
				entry(1, START - Awards.CLOCK_GRACE - 1), -- before the raid
				entry(2, START - Awards.CLOCK_GRACE), -- the server's clock ran ahead
				entry(3, START + Awards.END_GRACE), -- handed out after the last record
				entry(4, START + Awards.END_GRACE + 1), -- another run, after this raid ended
			},
		})
		assert.are.equal(2, #awards)
		assert.are.equal(2, awards[1].itemId)
		assert.are.equal(3, awards[2].itemId)
	end)

	it("ends the window at the raid's last record, not at the export", function()
		-- Exported the next day: a run in between must not land in this raid.
		local loot = { { itemId = 16800, looter = "Aeryn", at = START + 7200 } }
		local awards = awardsOf({ "Aeryn" }, {
			Aeryn = { entry(16800, START + 7200 + 60), entry(17011, START + 86400) },
		}, loot)
		assert.are.equal(1, #awards)
		assert.are.equal(16800, awards[1].itemId)
	end)

	it("never gives the export a value it would refuse, whatever the history holds", function()
		local Schema = Load.files(Load.CORE).Core.BridgeFormat.Schema
		local awards = awardsOf({ "Aeryn", "Brann" }, {
			Aeryn = {
				entry(16800, START + 600, { note = "\255", response = "ok\255", boss = "\192" }),
				entry(16801, START + 601, { id = string.format("%d-\255", START + 601) }), -- invalid id
				entry(16802, START + 602, { lootWon = "|Hitem:99999999999999999999|h[Huge]|h" }),
				entry(16803, START + 603, { responseID = 1e20 }),
			},
			["Brann-\255"] = { entry(17011, START + 700) }, -- matches Brann by name, but isn't valid
		})
		assert.are.equal(2, #awards)
		assert.is_nil(awards[1].note)
		assert.is_nil(awards[1].response)
		assert.is_nil(awards[1].boss)
		assert.are.equal(16803, awards[2].itemId)
		assert.is_nil(awards[2].responseId)
		local payload = {
			v = 1,
			kind = "raid-export",
			exportedAt = NOW,
			addonVersion = "0.1.0",
			exporter = "Aeryn",
			attendance = session({ "Aeryn" }).attendance,
			loot = {},
			items = {},
			awards = awards,
		}
		local checked = Schema.Validate(payload)
		assert.is_true(checked.success, checked.error and checked.error.message)
	end)

	it("cuts long text on a character, inside the export's limits", function()
		local Schema = Load.files(Load.CORE).Core.BridgeFormat.Schema
		local awards = awardsOf({ "Aeryn" }, {
			Aeryn = {
				entry(16800, START + 600, {
					note = string.rep("\195\169", 150), -- 300 bytes, 150 UTF-16 units
					response = string.rep("x", 63) .. "\195\169", -- the cut at 64 bytes lands inside the é
				}),
			},
		})
		local award = awards[1]
		-- Whole characters only, and within 200 bytes (Core.Truncate may give up the last whole one).
		assert.is_true(#award.note <= 200 and #award.note >= 198)
		assert.are.equal("", (award.note:gsub("\195\169", "")))
		assert.are.equal(string.rep("x", 63), award.response)
		assert.is_true(Schema.Utf8(award.note))
		assert.is_true(Schema.Validate({
			v = 1,
			kind = "raid-export",
			exportedAt = NOW,
			addonVersion = "0.1.0",
			exporter = "Aeryn",
			attendance = session({ "Aeryn" }).attendance,
			loot = {},
			items = {},
			awards = awards,
		}).success)
	end)

	it("needs a winner of two characters, not two bytes", function()
		-- "é" is two bytes but one UTF-16 unit, under the export's name minimum.
		local awards = awardsOf({ "Aeryn", "\195\169-Stonemaul" }, {
			["\195\169"] = { entry(18203, START + 600) },
			Aeryn = { entry(16800, START + 700) },
		})
		assert.are.equal(1, #awards)
		assert.are.equal("Aeryn", awards[1].winner)
	end)

	it("starts the window at the first boss pull when it came before the first snapshot", function()
		local context = { session = session({ "Aeryn" }) }
		context.session.encounters = { { name = "Lucifron", startedAt = START - 3600, endedAt = START, killed = true } }
		context.history = { Aeryn = { entry(16800, START - 3000) } }
		assert.are.equal(1, #Awards.FromRCLootCouncil(context))
	end)

	it("leaves out winners who weren't in the raid", function()
		local awards = awardsOf({ "Aeryn" }, {
			Aeryn = { entry(16800, START + 600) },
			Kol = { entry(17011, START + 600) },
		})
		assert.are.equal(1, #awards)
		assert.are.equal("Aeryn", awards[1].winner)
	end)

	it("matches a winner with a realm, and a Forever full name to a one-word snapshot name", function()
		local awards = awardsOf({ "Doran", "Bloodfen" }, {
			["Doran-Stonemaul"] = { entry(16800, START + 600) },
			["Bloodfen Il"] = { entry(17011, START + 700) },
		})
		assert.are.equal(2, #awards)
		assert.are.equal("Doran-Stonemaul", awards[1].winner)
		assert.are.equal("Bloodfen Il", awards[2].winner)
	end)

	it("still matches Name-Realm and First Last winners across several snapshots", function()
		local multi = {
			attendance = {
				{
					at = START,
					label = "start",
					members = { member("Doran"), member("Bloodfen"), member("Cyra-Stonemaul"), member("Kael") },
				},
				{
					at = START + 1800,
					label = "Lucifron",
					members = {
						member("Doran"),
						member("bloodfen"),
						member("Cyra-Stonemaul"),
						member("Kael-Stonemaul"),
					},
				},
			},
			loot = {},
		}
		local awards = Awards.FromRCLootCouncil({
			session = multi,
			history = {
				["Doran-Stonemaul"] = { entry(16800, START + 600) },
				["Bloodfen Il"] = { entry(17011, START + 700) },
				Cyra = { entry(17012, START + 800) },
				-- Kael and Kael-Stonemaul are two distinct names sharing a first/base name.
				["Kael Il"] = { entry(17013, START + 900) },
				["Kael-Other"] = { entry(17014, START + 1000) },
			},
			unknownBoss = "Unknown",
		})
		assert.are.equal(3, #awards)
		assert.are.equal("Doran-Stonemaul", awards[1].winner)
		assert.are.equal("Bloodfen Il", awards[2].winner)
		assert.are.equal("Cyra", awards[3].winner)
	end)

	it("never matches a full name by first name alone when two raiders share it", function()
		local inRaid = Awards.RaiderLookup({ "Bloodfen", "Bloodfen-Stonemaul" })
		assert.is_false(inRaid("Bloodfen Il"))
		assert.is_false(Awards.RaiderLookup({ "Bloodfen Xy" })("Bloodfen Il"))
		assert.is_true(Awards.RaiderLookup({ "Bloodfen Il" })("bloodfen il"))
		assert.is_true(Awards.RaiderLookup({ "Bloodfen", "bloodfen" })("Bloodfen Il"))
	end)

	it("keeps RCLootCouncil's word response ids and award reasons", function()
		local awards = awardsOf({ "Aeryn" }, {
			Aeryn = {
				entry(17011, START + 600, { response = "Disenchant", responseID = "DISENCHANT", isAwardReason = true }),
			},
		})
		assert.are.equal("DISENCHANT", awards[1].responseId)
		assert.is_true(awards[1].awardReason)
	end)

	it("drops the boss when RCLootCouncil didn't know it", function()
		local awards = awardsOf({ "Aeryn" }, { Aeryn = { entry(16800, START + 600, { boss = "Unknown" }) } })
		assert.is_nil(awards[1].boss)
	end)

	it("reads the same award once when it arrived twice", function()
		local twice = entry(16800, START + 600)
		local awards = awardsOf({ "Aeryn" }, { Aeryn = { twice, twice } })
		assert.are.equal(1, #awards)
	end)

	it("skips entries the export couldn't carry, and fields it would refuse", function()
		local awards = awardsOf({ "Aeryn" }, {
			Aeryn = {
				"not an entry",
				entry(16800, START + 600, { id = 42 }), -- no id string: from before RCLootCouncil 2.7
				entry(16800, START + 600, { id = "soon" }), -- no time in it
				entry(16800, START + 600, { lootWon = "[Arcanist Boots]" }), -- no item link
				entry(16800, START + 600, { id = string.rep("9", 65) }), -- longer than an id may be
				entry(17011, START + 700, {
					votes = -1,
					note = "",
					response = string.rep("x", 80),
					responseID = 1.5,
					boss = 7,
				}),
			},
			[42] = { entry(16800, START + 600) }, -- not a name
			A = { entry(16800, START + 600) }, -- too short for a name
		})
		assert.are.equal(1, #awards)
		local award = awards[1]
		assert.are.equal(17011, award.itemId)
		assert.is_nil(award.votes)
		assert.is_nil(award.note)
		assert.are.equal(64, #award.response)
		assert.is_nil(award.responseId)
		assert.is_nil(award.boss)
	end)

	it("caps the awards at the export's limit", function()
		local entries = {}
		for index = 1, 5 do
			entries[index] = entry(16800 + index, START + index)
		end
		local max = Awards.MAX
		Awards.MAX = 3
		local awards = awardsOf({ "Aeryn" }, { Aeryn = entries })
		Awards.MAX = max
		assert.are.equal(3, #awards)
		assert.are.equal(16801, awards[1].itemId)
	end)

	it("returns nothing without RCLootCouncil, or before the raid has started", function()
		assert.are.same({}, awardsOf({ "Aeryn" }, nil))
		assert.are.same({}, awardsOf({ "Aeryn" }, "not a table"))
		local empty = { attendance = {}, loot = {} }
		local history = { Aeryn = { entry(16800, START + 600) } }
		assert.are.same({}, Awards.FromRCLootCouncil({ session = empty, history = history }))
	end)
end)
