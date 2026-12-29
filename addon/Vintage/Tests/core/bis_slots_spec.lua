-- Core.BisSlots: one BIS win per slot, from Gargul's award history.
local Load = dofile("Tests/support/load.lua")

local BisSlots

before_each(function()
	BisSlots = Load.files({ "Core/init.lua", "Core/Tokens.lua", "Core/BisSlots.lua" }).Core.BisSlots
end)

local GLOVES_TOKEN = 279036
local EQUIP = {
	[1] = "INVTYPE_HAND",
	[2] = "INVTYPE_FINGER",
	[3] = "INVTYPE_FINGER",
	[4] = "INVTYPE_TRINKET",
	[5] = "INVTYPE_2HWEAPON",
	[6] = "INVTYPE_WEAPON",
	[7] = "INVTYPE_SHIELD",
	[8] = "INVTYPE_ROBE",
	[9] = "INVTYPE_CHEST",
	[10] = "INVTYPE_BAG",
	[11] = "INVTYPE_WEAPONMAINHAND",
	[12] = "",
}

local function slotOf(itemId)
	return BisSlots.Slot(itemId, EQUIP[itemId])
end

local LABELS = { [101] = "BIS", [100] = "MS", [99] = "OS" }

local function roll(player, max, amount)
	return { player = player, min = 1, max = max, amount = amount or 50, classification = LABELS[max] }
end

local function award(itemId, winner, max, extra)
	local entry = {
		itemID = itemId,
		itemLink = "[Item " .. itemId .. "]",
		awardedTo = winner,
		timestamp = 1000 + itemId,
		OS = false,
		winningRollType = LABELS[max],
		Rolls = { roll(winner, max) },
	}
	for key, value in pairs(extra or {}) do
		entry[key] = value
	end
	return entry
end

local function flagged(history, itemId, rolls)
	local names = {}
	for index, flag in ipairs(BisSlots.Check({ history = history, itemId = itemId, rolls = rolls, slotOf = slotOf }).flags) do
		names[index] = flag.player
	end
	return names
end

local ME = "Bram Ble"

describe("Core.BisSlots", function()
	it("flags a BIS roll on gloves after tier gloves won with BIS", function()
		local history = { a = award(GLOVES_TOKEN, ME, 101) }
		local check = BisSlots.Check({ history = history, itemId = 1, rolls = { roll(ME, 101) }, slotOf = slotOf })
		assert.are.equal("hands", check.slot)
		assert.are.equal(ME, check.flags[1].player)
		assert.are.equal("[Item 279036]", check.flags[1].wins[1].link)
	end)

	it("doesn't count a mainspec or offspec win", function()
		assert.are.same({}, flagged({ a = award(GLOVES_TOKEN, ME, 100) }, 1, { roll(ME, 101) }))
		assert.are.same({}, flagged({ a = award(GLOVES_TOKEN, ME, 99) }, 1, { roll(ME, 101) }))
	end)

	it("leaves mainspec rolls, other people, and other slots alone", function()
		local history = { a = award(GLOVES_TOKEN, ME, 101) }
		assert.are.same({}, flagged(history, 1, { roll(ME, 100) }))
		assert.are.same({}, flagged(history, 1, { roll("Mina Vale", 101) }))
		assert.are.same({}, flagged(history, 4, { roll(ME, 101) }))
	end)

	it("doesn't count losing a BIS roll", function()
		local lost = award(GLOVES_TOKEN, "Mina Vale", 101)
		lost.Rolls[2] = roll(ME, 101)
		assert.are.same({}, flagged({ a = lost }, 1, { roll(ME, 101) }))
	end)

	it("allows two rings and two trinkets, then flags the third", function()
		local one = { a = award(2, ME, 101) }
		local two = { a = award(2, ME, 101), b = award(3, ME, 101) }
		assert.are.same({}, flagged(one, 3, { roll(ME, 101) }))
		assert.are.same({ ME }, flagged(two, 3, { roll(ME, 101) }))
		local trinkets = { a = award(4, ME, 101), b = award(4, ME, 101) }
		assert.are.same({ ME }, flagged(trinkets, 4, { roll(ME, 101) }))
	end)

	it("counts an award once when its trade was retried", function()
		local function ring(at, extra)
			local entry = award(2, ME, 101, { timestamp = at, checksum = "c" .. at })
			entry.Rolls[1].time = 900
			for key, value in pairs(extra or {}) do
				entry[key] = value
			end
			return entry
		end
		local first, retry, again = ring(1000, { itemGUID = "Item-1" }), ring(1006), ring(1013)
		local history = { c1000 = first, c1006 = retry, c1013 = again }
		assert.are.same({}, flagged(history, 3, { roll(ME, 101) }))
		-- Awards other raiders receive carry no item id: the earliest counts.
		first.itemGUID = nil
		assert.are.same({}, flagged(history, 3, { roll(ME, 101) }))
		-- Two copies from one roll-off have an id each.
		first.itemGUID, retry.itemGUID = "Item-1", "Item-2"
		assert.are.same({ ME }, flagged(history, 3, { roll(ME, 101) }))
	end)

	it("doesn't call a retried trade a repeat win", function()
		local first, retry = award(1, ME, 101, { itemGUID = "Item-1" }), award(1, ME, 101, { timestamp = 1006 })
		first.Rolls[1].time, retry.Rolls[1].time = 900, 900
		assert.is_nil((BisSlots.Repeat({ a = first, b = retry }, retry, slotOf)))
		retry.Rolls[1].time = 950
		assert.is_not_nil((BisSlots.Repeat({ a = first, b = retry }, retry, slotOf)))
	end)

	it("treats a robe as a chest", function()
		assert.are.same({ ME }, flagged({ a = award(8, ME, 101) }, 9, { roll(ME, 101) }))
	end)

	it("counts a two-hander as both hands", function()
		assert.are.same({ ME }, flagged({ a = award(5, ME, 101) }, 7, { roll(ME, 101) }))
		assert.are.same({ ME }, flagged({ a = award(7, ME, 101) }, 5, { roll(ME, 101) }))
	end)

	it("gives a one-hander whichever hand is free", function()
		assert.are.same({}, flagged({ a = award(6, ME, 101) }, 6, { roll(ME, 101) }))
		assert.are.same({}, flagged({ a = award(7, ME, 101) }, 6, { roll(ME, 101) }))
		assert.are.same({ ME }, flagged({ a = award(7, ME, 101), b = award(6, ME, 101) }, 6, { roll(ME, 101) }))
		assert.are.same({ ME }, flagged({ a = award(11, ME, 101) }, 11, { roll(ME, 101) }))
	end)

	it("blocks every hand item after a two-hander", function()
		local history = { a = award(5, ME, 101) }
		for _, itemId in ipairs({ 5, 6, 7, 11 }) do
			assert.are.same({ ME }, flagged(history, itemId, { roll(ME, 101) }))
		end
	end)

	it("lets a dual wielder win a main hand and an off hand, either one a one-hander", function()
		local MAIN, OFF, ONE = 11, 7, 6
		for _, pair in ipairs({ { MAIN, OFF }, { OFF, MAIN }, { MAIN, ONE }, { ONE, MAIN }, { OFF, ONE }, { ONE, OFF } }) do
			assert.are.same({}, flagged({ a = award(pair[1], ME, 101) }, pair[2], { roll(ME, 101) }))
			local both = { a = award(pair[1], ME, 101), b = award(pair[2], ME, 101) }
			for _, itemId in ipairs({ MAIN, OFF, ONE, 5 }) do
				assert.are.same({ ME }, flagged(both, itemId, { roll(ME, 101) }))
			end
		end
	end)

	it("sets a repeat two-hander aside so the free hand stays open", function()
		local MAIN, OFF, TWO = 11, 7, 5
		for _, pair in ipairs({ { MAIN, OFF }, { OFF, MAIN } }) do
			local history = {
				a = award(pair[1], ME, 101, { timestamp = 1000, checksum = "a" }),
				b = award(TWO, ME, 101, { timestamp = 2000, checksum = "b" }),
			}
			assert.are.same({}, flagged(history, pair[2], { roll(ME, 101) }))
			assert.are.same({ ME }, flagged(history, TWO, { roll(ME, 101) }))
			assert.is_nil((BisSlots.Repeat(history, award(pair[2], ME, 101, { timestamp = 3000 }), slotOf)))
			assert.is_not_nil((BisSlots.Repeat(history, award(TWO, ME, 101, { timestamp = 3000 }), slotOf)))
			history.c = award(pair[2], ME, 101, { timestamp = 3000, checksum = "c" })
			for _, itemId in ipairs({ MAIN, OFF, 6, TWO }) do
				assert.are.same({ ME }, flagged(history, itemId, { roll(ME, 101) }))
			end
		end
	end)

	it("keeps an earlier one-hander when a repeat two-hander doesn't fit", function()
		local MAIN, OFF, ONE, TWO = 11, 7, 6, 5
		local history = {
			a = award(ONE, ME, 101, { timestamp = 1000, checksum = "a" }),
			b = award(TWO, ME, 101, { timestamp = 2000, checksum = "b" }),
		}
		for _, itemId in ipairs({ MAIN, OFF, ONE }) do
			assert.are.same({}, flagged(history, itemId, { roll(ME, 101) }))
		end
		assert.are.same({ ME }, flagged(history, TWO, { roll(ME, 101) }))
		local wins = BisSlots.Wins(history, slotOf)[BisSlots.NameKey(ME)]
		assert.are.equal(1, #wins)
		assert.are.equal(ONE, wins[1].itemId)
	end)

	it("breaks equal timestamps by checksum like the website", function()
		local history = {
			b = award(5, ME, 101, { timestamp = 1000, checksum = "b" }),
			a = award(11, ME, 101, { timestamp = 1000, checksum = "a" }),
		}
		assert.are.same({}, flagged(history, 7, { roll(ME, 101) }))
	end)

	it("doesn't cover bags and items that aren't worn", function()
		assert.are.same({}, flagged({ a = award(10, ME, 101) }, 10, { roll(ME, 101) }))
		assert.are.same({}, flagged({ a = award(12, ME, 101) }, 12, { roll(ME, 101) }))
	end)

	it("reads the winner's own roll when an award carries no roll type", function()
		local synced = award(GLOVES_TOKEN, ME, 101)
		synced.winningRollType = nil
		assert.are.same({ ME }, flagged({ a = synced }, 1, { roll(ME, 101) }))
	end)

	it("follows an award given to someone else afterwards", function()
		local moved = award(GLOVES_TOKEN, ME, 101)
		moved.Rolls[2] = roll("Mina Vale", 100)
		moved.awardedTo = "Mina Vale"
		assert.are.same({}, flagged({ a = moved }, 1, { roll(ME, 101), roll("Mina Vale", 101) }))
	end)

	it("uses the winning type when the winner rolled both", function()
		local entry = award(GLOVES_TOKEN, ME, 100)
		entry.Rolls[2] = roll(ME, 101)
		assert.is_false(BisSlots.WonWithBis(entry))
	end)

	it("goes by the range, not the label", function()
		local entry = award(GLOVES_TOKEN, ME, 101, { winningRollType = "Best" })
		entry.Rolls[1].classification = "Best"
		assert.is_true(BisSlots.WonWithBis(entry))
	end)

	it("flags a person once, in any spelling of their name", function()
		local history = { a = award(GLOVES_TOKEN, "bram-ble", 101) }
		assert.are.same({ ME }, flagged(history, 1, { roll(ME, 101), roll(ME, 101) }))
	end)

	it("says when an item's slot isn't known, and survives malformed awards", function()
		local check = BisSlots.Check({ history = {}, itemId = 999, rolls = { roll(ME, 101) }, slotOf = slotOf })
		assert.is_nil(check.slot)
		assert.are.equal(1, check.bisRolls)
		local broken = { a = 5, b = {}, c = { awardedTo = ME }, d = { awardedTo = ME, Rolls = { 1, {} } } }
		assert.are.same({}, flagged(broken, 1, { roll(ME, 101) }))
		assert.are.same({}, flagged(nil, 1, nil))
	end)

	it("finds a repeat award, whether or not the history holds it yet", function()
		local first, second = award(GLOVES_TOKEN, ME, 101), award(1, ME, 101, { checksum = "b" })
		local wins, slot = BisSlots.Repeat({ a = first }, second, slotOf)
		assert.are.equal("hands", slot)
		assert.are.equal(GLOVES_TOKEN, wins[1].itemId)
		assert.are.equal(1, #(BisSlots.Repeat({ a = first, b = second }, second, slotOf)))
		assert.is_nil((BisSlots.Repeat({ b = second }, second, slotOf)))
		assert.is_nil((BisSlots.Repeat({ a = first }, award(1, ME, 100), slotOf)))
	end)

	describe("with the website's wins", function()
		local function site(extra)
			local bis = { tierStartsAt = 5000, used = {}, corrected = {} }
			for key, value in pairs(extra or {}) do
				bis[key] = value
			end
			return bis
		end

		local function names(history, bis)
			local check = BisSlots.Check({
				history = history,
				itemId = 1,
				rolls = { roll(ME, 101), roll("Mina Vale", 101) },
				slotOf = slotOf,
				site = bis,
			})
			local out = {}
			for index, flag in ipairs(check.flags) do
				out[index] = flag.player
			end
			return out
		end

		local function wonGloves(name, at)
			return { name = name, wins = { { slot = "hands", itemId = GLOVES_TOKEN, at = at } } }
		end

		it("flags a win Gargul doesn't have here", function()
			assert.are.same({ ME }, names({}, site({ used = { wonGloves("bram-ble", 6000) } })))
		end)

		it("still counts tonight's awards, and drops last tier's", function()
			assert.are.same({ ME }, names({ a = award(GLOVES_TOKEN, ME, 101, { timestamp = 5000 }) }, site()))
			assert.are.same({}, names({ a = award(GLOVES_TOKEN, ME, 101, { timestamp = 4999 }) }, site()))
		end)

		it("follows an officer's correction over Gargul", function()
			local history = { a = award(GLOVES_TOKEN, ME, 101, { timestamp = 6000 }) }
			local corrected = { { itemId = GLOVES_TOKEN, at = 6000 } }
			assert.are.same({}, names(history, site({ corrected = corrected })))
			assert.are.same(
				{ "Mina Vale" },
				names(history, site({ corrected = corrected, used = { wonGloves("Mina Vale", 6000) } }))
			)
		end)

		it("counts an award both have once", function()
			local ring = { name = ME, wins = { { slot = "finger", itemId = 2, at = 6000 } } }
			local wins = BisSlots.Wins({ a = award(2, ME, 101, { timestamp = 6000 }) }, slotOf, site({ used = { ring } }))
			assert.are.equal(1, #wins["bram ble"])
		end)

		it("finds a repeat award, but not the same award", function()
			local bis = site({ used = { wonGloves(ME, 6000) } })
			assert.are.equal(1, #(BisSlots.Repeat({}, award(1, ME, 101, { timestamp = 7000 }), slotOf, bis)))
			assert.is_nil((BisSlots.Repeat({}, award(GLOVES_TOKEN, ME, 101, { timestamp = 6000 }), slotOf, bis)))
		end)

		it("sets a repeat two-hander aside after a weapon the website already has", function()
			local MAIN, OFF, ONE, TWO = 11, 7, 6, 5
			local repeatTwoHand = { b = award(TWO, ME, 101, { timestamp = 7000, checksum = "b" }) }
			local function withWeapon(slot, itemId)
				return site({ used = { { name = ME, wins = { { slot = slot, itemId = itemId, at = 6000 } } } } })
			end
			local function checkItem(history, itemId, bis)
				return BisSlots.Check({
					history = history,
					itemId = itemId,
					rolls = { roll(ME, 101) },
					slotOf = slotOf,
					site = bis,
				}).flags
			end

			assert.are.same({}, checkItem(repeatTwoHand, OFF, withWeapon("main-hand", MAIN)))
			assert.are.same({}, checkItem(repeatTwoHand, MAIN, withWeapon("off-hand", OFF)))
			for _, itemId in ipairs({ MAIN, OFF, ONE }) do
				assert.are.same({}, checkItem(repeatTwoHand, itemId, withWeapon("one-hand", ONE)))
			end
			assert.are.equal(1, #checkItem(repeatTwoHand, TWO, withWeapon("one-hand", ONE)))
			assert.are.equal(1, #checkItem({}, OFF, withWeapon("two-hand", TWO)))
			assert.are.equal(1, #checkItem({}, MAIN, withWeapon("two-hand", TWO)))

			-- Also when Gargul still holds the website's earlier weapon alongside the repeat.
			local both = {
				a = award(MAIN, ME, 101, { timestamp = 6000, checksum = "a" }),
				b = award(TWO, ME, 101, { timestamp = 7000, checksum = "b" }),
			}
			assert.are.same({}, checkItem(both, OFF, withWeapon("main-hand", MAIN)))
			assert.are.equal(1, #BisSlots.Wins(both, slotOf, withWeapon("main-hand", MAIN))[BisSlots.NameKey(ME)])
		end)
	end)

	it("tells whether Gargul tracks 1-101", function()
		assert.is_true(BisSlots.TracksBis({ { "BIS", 1, 101, 1 }, { "MS", 1, 100, 2 } }))
		assert.is_false(BisSlots.TracksBis({ { "MS", 1, 100, 1 } }))
		assert.is_false(BisSlots.TracksBis(nil))
	end)
end)

describe("which slots are left", function()
	local function names(entries)
		local out = {}
		for index, entry in ipairs(entries) do
			out[index] = entry.slot .. (entry.left and ":" .. entry.left or "")
		end
		return table.concat(out, " ")
	end
	local function status(...)
		local won = {}
		for index, slot in ipairs({ ... }) do
			won[index] = { slot = slot }
		end
		local result = BisSlots.Status(won)
		return names(result.open), names(result.used)
	end

	it("lists every slot as open for someone who has won nothing", function()
		local open, used = status()
		assert.are.equal("head neck shoulder back chest wrist hands waist legs feet finger trinket weapon ranged", open)
		assert.are.equal("", used)
	end)

	it("counts what is left of a pair", function()
		local open, used = status("head", "finger", "trinket", "trinket")
		assert.are.equal("neck shoulder back chest wrist hands waist legs feet finger:1 weapon ranged", open)
		assert.are.equal("head trinket", used)
	end)

	it("names the weapon slots only while some are used", function()
		local open, used = status("main-hand")
		assert.matches("feet finger trinket off%-hand one%-hand ranged$", open)
		assert.are.equal("main-hand two-hand", used)
		open, used = status("two-hand")
		assert.are.equal("weapon", used)
		assert.matches("trinket ranged$", open)
		open, used = status("one-hand")
		assert.matches("main%-hand off%-hand one%-hand ranged$", open)
		assert.are.equal("two-hand", used)
	end)
end)

describe("a bis-rolls whisper", function()
	it("is the question in any spelling, and nothing else", function()
		for _, text in ipairs({ "bis-rolls", "BIS Rolls", "!bis", "bis rolls?", "Bis-Slots", "my bis", "bisroll" }) do
			assert.is_true(BisSlots.IsQuestion(text), text)
		end
		for _, text in ipairs({ "", "is this bis for me?", "bis rolls are broken", "rolls", string.rep("b", 300) }) do
			assert.is_false(BisSlots.IsQuestion(text), text)
		end
		assert.is_false(BisSlots.IsQuestion(nil))
	end)
end)
