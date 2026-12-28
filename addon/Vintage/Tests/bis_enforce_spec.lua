-- BIS checks for whoever runs the loot, on the fake client with a stand-in for the parts of
-- Gargul they read and wrap.
local Host = dofile("Tests/support/wow.lua")
local Load = dofile("Tests/support/load.lua")

local MINA, BRAM = "Mina Vale", "Bram Ble"
local GLOVES, HELM = 19407, 19408
local GLOVES_LINK = "|cnIQ4:|Hitem:19407::::::::60|h[Gemcutter's Grips]|h|r"
local WON_LINK = "|cnIQ4:|Hitem:19400::::::::60|h[Old Gloves]|h|r"
local BRACKETS = { { "BIS", 1, 101, 1, false }, { "MS", 1, 100, 2, false }, { "OS", 1, 99, 3, true } }

local function roll(player, max, amount)
	local label = max == 101 and "BIS" or max == 100 and "MS" or "OS"
	return { player = player, min = 1, max = max, amount = amount or 50, classification = label, time = 5 }
end

local function wonGloves(player)
	return {
		itemID = 19400,
		itemLink = WON_LINK,
		awardedTo = player,
		timestamp = 1797900000,
		Rolls = { roll(player, 101) },
	}
end

local function fakeGargul(options)
	local listeners = {}
	local gargul = { made = {}, User = { fqn = "Aeryn Vale" } }
	gargul.Events = {
		register = function(_, id, event, callback)
			listeners[event] = listeners[event] or {}
			listeners[event][id] = callback
			return true
		end,
	}
	gargul.DB = {
		history = options.history or { a = wonGloves(MINA) },
		get = function(self, key)
			return key == "AwardHistory" and self.history or nil
		end,
	}
	gargul.MasterLooterUI = { awardedCurrentItem = true }
	gargul.RollOff = {
		CurrentRollOff = {},
		startedByMe = function()
			return options.mine ~= false
		end,
		buildSortedRollData = function(self)
			local rows = {}
			for index, entry in ipairs(self.CurrentRollOff.Rolls) do
				rows[index] =
					{ player = entry.player, classification = entry.classification, sortPriority = 10001, rollNotes = {} }
			end
			return rows
		end,
		award = function(_, roller, link, bracket)
			gargul.made[#gargul.made + 1] = roller .. " " .. tostring(bracket[1])
			gargul.fire("GL.ITEM_AWARDED", {
				checksum = "new",
				itemID = GLOVES,
				itemLink = link,
				awardedTo = roller,
				timestamp = time(),
				winningRollType = bracket[1],
				Rolls = gargul.RollOff.CurrentRollOff.Rolls,
			})
		end,
	}
	gargul.Interface = {
		Award = {
			itemLink = function()
				return GLOVES_LINK
			end,
			confirmAward = function(_, winner)
				gargul.made[#gargul.made + 1] = "window " .. winner
			end,
		},
	}
	gargul.AwardedLoot = {
		editWinner = function(_, checksum, winner)
			gargul.made[#gargul.made + 1] = "edit " .. checksum .. " " .. winner
		end,
	}
	function gargul.fire(event, ...)
		for _, callback in pairs(listeners[event] or {}) do
			callback(event, ...)
		end
	end
	function gargul.start(...)
		gargul.RollOff.CurrentRollOff =
			{ itemID = GLOVES, itemLink = GLOVES_LINK, Rolls = {}, SupportedRolls = BRACKETS }
		gargul.fire("GL.ROLLOFF_STARTED")
		for _, entry in ipairs({ ... }) do
			table.insert(gargul.RollOff.CurrentRollOff.Rolls, entry)
			gargul.fire("GL.ROLLOFF_ROLL_ACCEPTED")
		end
	end
	return gargul
end

local GLOBALS = {
	"Gargul",
	"C_Item",
	"GetNumSubgroupMembers",
	"GetRaidRosterInfo",
	"UnitIsGroupLeader",
	"UnitIsGroupAssistant",
	"UnitIsConnected",
}

--- Login with BIS checks on, in a raid of Aeryn, Mina, and Bram.
local function start(options)
	options = options or {}
	local host = Host.New()
	_G.VintageDB = nil
	_G.C_Item = {
		GetItemInfoInstant = function(itemId)
			local slots = { [GLOVES] = "INVTYPE_HAND", [19400] = "INVTYPE_HAND", [HELM] = "INVTYPE_HEAD" }
			return itemId, "Armor", "Cloth", slots[itemId], 1, 4, 1
		end,
	}
	local roster = options.roster or { "Aeryn", "Mina-Vale", "Bram-Ble" }
	_G.IsInGroup = function()
		return true
	end
	_G.IsInRaid = _G.IsInGroup
	_G.GetNumGroupMembers = function()
		return #roster
	end
	_G.GetRaidRosterInfo = function(index)
		return roster[index], 0, 1, 60, "Mage", "MAGE", "", true
	end
	_G.UnitIsGroupLeader = function()
		return options.leader ~= false
	end
	_G.UnitIsGroupAssistant = function()
		return false
	end
	host.said = {}
	_G.SendChatMessage = function(text, channel, _, target)
		host.said[#host.said + 1] = { text = text, to = target or channel }
	end
	_G.C_ChatInfo.InChatMessagingLockdown = function()
		return host.locked == true
	end
	local gargul = fakeGargul(options)
	if options.old then
		gargul.RollOff.award = nil
	end
	_G.Gargul = gargul
	local ns = Load.toc()
	host:Login()
	ns.db.profile.bisEnforce = options.on ~= false
	if options.record ~= false then
		ns.db.char.session.import = { bis = { tierStartsAt = 0, used = options.used or {}, corrected = {} } }
	end
	host:TakePrinted()
	return host, ns, gargul
end

local function press(host, ns, confirm)
	host.uptime = host.uptime + 1
	ns.BisConfirm:Decide(confirm)
end

after_each(function()
	for _, name in ipairs(GLOBALS) do
		_G[name] = nil
	end
end)

describe("a BIS roll on a used slot", function()
	it("is answered in raid chat once, and only when it happens", function()
		local host, _, gargul = start()
		gargul.start()
		assert.are.same({}, host.said)
		gargul.RollOff.CurrentRollOff.Rolls = { roll(BRAM, 101), roll(MINA, 101) }
		gargul.fire("GL.ROLLOFF_ROLL_ACCEPTED")
		table.insert(gargul.RollOff.CurrentRollOff.Rolls, roll(MINA, 101))
		gargul.fire("GL.ROLLOFF_ROLL_ACCEPTED")
		assert.are.equal(1, #host.said)
		assert.are.equal("RAID", host.said[1].to)
		assert.are.equal(
			"[Vintage] Mina Vale already used BIS for hands on "
				.. WON_LINK
				.. " ("
				.. date("%b %d", 1797900000)
				.. "). Please roll 100 (MS) or 99 (OS).",
			host.said[1].text
		)
		assert.are.same({}, host.errors)
	end)

	it("is left alone when it is mainspec, when the setting is off, and when someone else runs the loot", function()
		local host, _, gargul = start()
		gargul.start(roll(MINA, 100))
		assert.are.same({}, host.said)
		for _, options in ipairs({ { on = false }, { mine = false } }) do
			host, _, gargul = start(options)
			gargul.start(roll(MINA, 101))
			assert.are.same({}, host.said)
		end
	end)

	it("keeps the line within the game's limit", function()
		local entry = wonGloves(MINA)
		entry.itemLink = "|cnIQ4:|Hitem:19400" .. string.rep(":1234", 40) .. "|h[Old Gloves]|h|r"
		local host, _, gargul = start({ history = { a = entry } })
		gargul.start(roll(MINA, 101))
		assert.matches("hands on %[Old Gloves%] %(", host.said[1].text)
		assert.is_true(#host.said[1].text <= 255)
	end)

	it("says so to the loot master when the game has chat locked", function()
		local host, _, gargul = start()
		host.locked = true
		gargul.start(roll(MINA, 101))
		assert.are.same({}, host.said)
		assert.matches("Couldn't say this in chat", host:TakePrinted())
	end)

	it("goes last in Gargul's list, marked, while the same person's mainspec roll stays", function()
		local _, _, gargul = start()
		gargul.start(roll(MINA, 101, 90), roll(BRAM, 101, 10), roll(MINA, 100, 60))
		local rows = gargul.RollOff:buildSortedRollData()
		assert.are.same(
			{ "Bram Ble BIS", "Mina Vale MS", "Mina Vale BIS" },
			{
				rows[1].player .. " " .. rows[1].classification,
				rows[2].player .. " " .. rows[2].classification,
				rows[3].player .. " " .. rows[3].classification,
			}
		)
		assert.matches("BIS used", rows[3].rollNotes[1])
		assert.are.same({}, rows[2].rollNotes)
	end)
end)

describe("awarding it", function()
	it("asks first, and Cancel leaves the item to award", function()
		local host, ns, gargul = start()
		gargul.start(roll(MINA, 101))
		gargul.RollOff:award(MINA, GLOVES_LINK, BRACKETS[1])
		assert.is_true(ns.BisConfirm:IsShown())
		assert.are.equal("Mina Vale already used BIS for hands", ns.BisConfirm.headline:GetText())
		assert.matches("Won: .*Old Gloves", ns.BisConfirm.won:GetText())
		press(host, ns, false)
		assert.is_false(ns.BisConfirm:IsShown())
		assert.are.same({}, gargul.made)
		assert.is_false(gargul.MasterLooterUI.awardedCurrentItem)
		assert.are.same({}, host.errors)
	end)

	it("goes on when the loot master says so, without warning them again", function()
		local host, ns, gargul = start()
		gargul.start(roll(MINA, 101))
		host:TakePrinted()
		gargul.RollOff:award(MINA, GLOVES_LINK, BRACKETS[1])
		-- A double-click on Gargul's button isn't an answer.
		ns.BisConfirm:Decide(true)
		assert.are.same({}, gargul.made)
		press(host, ns, true)
		assert.are.same({ "Mina Vale BIS" }, gargul.made)
		assert.is_false(ns.BisConfirm:IsShown())
		assert.is_true(gargul.MasterLooterUI.awardedCurrentItem)
		assert.are.equal("", host:TakePrinted())
		assert.are.same({}, host.errors)
	end)

	it("doesn't ask about a mainspec win, a free slot, or with the setting off", function()
		local _, ns, gargul = start()
		gargul.start(roll(MINA, 101), roll(MINA, 100), roll(BRAM, 101))
		gargul.RollOff:award(MINA, GLOVES_LINK, BRACKETS[2])
		gargul.RollOff:award(BRAM, GLOVES_LINK, BRACKETS[1])
		assert.are.same({ "Mina Vale MS", "Bram Ble BIS" }, gargul.made)
		ns.db.profile.bisEnforce = false
		gargul.RollOff:award(MINA, GLOVES_LINK, BRACKETS[1])
		assert.are.equal(3, #gargul.made)
	end)

	it("asks from Gargul's award window, and when an award is changed", function()
		local host, ns, gargul = start()
		gargul.start(roll(BRAM, 101), roll(MINA, 101))
		gargul.Interface.Award:confirmAward(MINA)
		assert.is_true(ns.BisConfirm:IsShown())
		press(host, ns, true)
		gargul.DB.history.b = {
			checksum = "b",
			itemID = GLOVES,
			itemLink = GLOVES_LINK,
			awardedTo = BRAM,
			timestamp = 1797900500,
			winningRollType = "BIS",
			Rolls = { roll(BRAM, 101), roll(MINA, 101) },
		}
		gargul.AwardedLoot:editWinner("b", MINA)
		assert.is_true(ns.BisConfirm:IsShown())
		press(host, ns, false)
		assert.are.same({ "window Mina Vale" }, gargul.made)
	end)

	it("drops the question when the next item is rolled", function()
		local host, ns, gargul = start()
		gargul.start(roll(MINA, 101))
		gargul.RollOff:award(MINA, GLOVES_LINK, BRACKETS[1])
		gargul.start()
		assert.is_false(ns.BisConfirm:IsShown())
		press(host, ns, true)
		assert.are.same({}, gargul.made)
	end)

	it("never stops loot: a fault in the check awards as usual", function()
		local host, _, gargul = start()
		gargul.start(roll(MINA, 101))
		gargul.DB.get = function()
			return { a = setmetatable({}, {
				__index = function()
					error("changed")
				end,
			}) }
		end
		gargul.RollOff:award(MINA, GLOVES_LINK, BRACKETS[1])
		assert.are.same({ "Mina Vale BIS" }, gargul.made)
		assert.matches("award check failed", table.concat(host.errors, "\n"))
	end)
end)

describe("a roll starting", function()
	it("says once when the website's wins aren't loaded", function()
		local host, _, gargul = start({ record = false })
		gargul.start()
		assert.matches("aren't loaded", host:TakePrinted())
		gargul.start()
		assert.are.equal("", host:TakePrinted())
	end)

	it("says once when Gargul can't be asked to wait", function()
		local host, _, gargul = start({ old = true })
		gargul.start()
		assert.matches("This version of Gargul", host:TakePrinted())
		gargul.start()
		assert.are.equal("", host:TakePrinted())
	end)
end)

describe("a bis-rolls whisper", function()
	local USED = { { name = MINA, wins = { { slot = "head", itemId = HELM, at = 5 }, { slot = "finger", itemId = 3, at = 6 } } } }

	it("is answered with the slots left and used", function()
		local host = start({ used = USED })
		host:Fire("CHAT_MSG_WHISPER", "BIS-rolls", "Mina-Vale")
		assert.are.same({
			{
				text = "[Vintage] You can roll BIS on: neck, shoulders, back, chest, wrists, waist, legs, feet, rings (1 left), trinkets, weapons, ranged.",
				to = "Mina-Vale",
			},
			{ text = "[Vintage] BIS already used: head, hands.", to = "Mina-Vale" },
		}, host.said)
		-- Again at once is ignored.
		host:Fire("CHAT_MSG_WHISPER", "bis", "Mina-Vale")
		assert.are.equal(2, #host.said)
		assert.are.same({}, host.errors)
	end)

	it("finds the raider when the whisper adds a realm, and tells someone with no wins", function()
		local host = start()
		host:Fire("CHAT_MSG_WHISPER", "!bis", "Bram-Ble-Stonemaul")
		assert.are.equal(1, #host.said)
		assert.matches("You haven't used BIS this tier", host.said[1].text)
		assert.are.equal("Bram-Ble-Stonemaul", host.said[1].to)
	end)

	it("finds the raider when the roster shows first names only", function()
		local host = start({ roster = { "Aeryn", "Mina" } })
		host:Fire("CHAT_MSG_WHISPER", "bis-rolls", "Mina-Vale")
		assert.are.equal("[Vintage] BIS already used: hands.", host.said[2].text)
	end)

	it("warns that earlier wins may be missing without the website's record", function()
		local host = start({ record = false })
		host:Fire("CHAT_MSG_WHISPER", "bis rolls", "Bram-Ble")
		assert.matches("may be missing", host.said[2].text)
	end)

	it("is ignored from outside the raid, for other talk, when secret, off, or for a plain raider", function()
		local host = start()
		host:Fire("CHAT_MSG_WHISPER", "bis-rolls", "Some-Stranger")
		host:Fire("CHAT_MSG_WHISPER", "is that bis for you?", "Mina-Vale")
		host:Fire("CHAT_MSG_WHISPER", host:Secret(), "Mina-Vale")
		host:Fire("CHAT_MSG_WHISPER", "bis-rolls", host:Secret())
		assert.are.same({}, host.said)
		assert.are.same({}, host.errors)
		for _, options in ipairs({ { on = false }, { leader = false, mine = false } }) do
			host = start(options)
			host:Fire("CHAT_MSG_WHISPER", "bis-rolls", "Mina-Vale")
			assert.are.same({}, host.said)
		end
	end)
end)
