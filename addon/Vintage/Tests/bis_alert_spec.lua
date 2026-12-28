-- The BIS alert on the fake client, with a stand-in for the parts of Gargul it reads.
local Host = dofile("Tests/support/wow.lua")
local Load = dofile("Tests/support/load.lua")

local ME, OTHER = "Bram Ble", "Mina Vale"
local GLOVES_TOKEN, GLOVES, UNKNOWN_ITEM = 279036, 19407, 55555

local function roll(player, max)
	return { player = player, min = 1, max = max, amount = 50, classification = max == 101 and "BIS" or "MS" }
end

--- Gargul as Vintage meets it: events, the current roll-off, and the award history.
local function fakeGargul(options)
	local listeners = {}
	local gargul = {
		User = { fqn = options.user or "Aeryn Vale" },
		Events = {
			register = function(_, id, event, callback)
				listeners[event] = listeners[event] or {}
				listeners[event][id] = callback
				return true
			end,
		},
		DB = {
			history = options.history or {},
			get = function(self, key)
				return key == "AwardHistory" and self.history or nil
			end,
		},
		RollOff = {
			CurrentRollOff = {},
			startedByMe = function()
				return options.awards ~= false
			end,
		},
	}
	function gargul.fire(event, ...)
		for _, callback in pairs(listeners[event] or {}) do
			callback(event, ...)
		end
	end
	function gargul.start(itemId)
		gargul.RollOff.CurrentRollOff = {
			itemID = itemId,
			itemLink = "[Gloves " .. itemId .. "]",
			Rolls = {},
			SupportedRolls = options.brackets or { { "BIS", 1, 101, 1 }, { "MS", 1, 100, 2 } },
		}
		gargul.fire("GL.ROLLOFF_STARTED")
	end
	function gargul.roll(player, max)
		table.insert(gargul.RollOff.CurrentRollOff.Rolls, roll(player, max))
		gargul.fire("GL.ROLLOFF_ROLL_ACCEPTED")
	end
	return gargul
end

local function start(options)
	options = options or {}
	local host = Host.New()
	_G.VintageDB = nil
	_G.C_Item = {
		GetItemInfoInstant = function(itemId)
			if itemId == GLOVES then
				return itemId, "Armor", "Cloth", "INVTYPE_HAND", 1, 4, 1
			end
		end,
	}
	_G.UnitIsGroupLeader = function()
		return options.leader == true
	end
	_G.UnitIsGroupAssistant = function()
		return false
	end
	_G.IsInGroup = function()
		return true
	end
	host.notices = {}
	_G.RaidNotice_AddMessage = function(_, text)
		host.notices[#host.notices + 1] = text
	end
	_G.RaidWarningFrame = {}
	_G.ChatTypeInfo = { RAID_WARNING = {} }
	local gargul = not options.without and fakeGargul(options) or nil
	_G.Gargul = gargul
	local ns = Load.toc()
	host:Login()
	host:TakePrinted()
	return host, ns, gargul
end

local function wonGloves()
	return {
		a = {
			itemID = GLOVES_TOKEN,
			itemLink = "[Corrupted Gloves of the Harbinger]",
			awardedTo = ME,
			timestamp = 1797900000,
			Rolls = { roll(ME, 101) },
		},
	}
end

after_each(function()
	for _, name in ipairs({ "Gargul", "C_Item", "RaidNotice_AddMessage", "RaidWarningFrame", "ChatTypeInfo" }) do
		_G[name] = nil
	end
end)

describe("BIS alert", function()
	it("flags the roll on screen and in chat, once, then again when rolling ends", function()
		local host, _, gargul = start({ history = wonGloves() })
		gargul.start(GLOVES)
		gargul.roll(ME, 101)
		local printed = host:TakePrinted()
		assert.matches("Bram Ble already used BIS for hands: %[Corrupted Gloves of the Harbinger%]", printed)
		assert.are.equal(1, #host.notices)

		gargul.roll(OTHER, 101)
		assert.are.equal("", host:TakePrinted())

		gargul.fire("GL.ROLLOFF_STOPPED")
		assert.matches("Can't win %[Gloves 19407%] with BIS: Bram Ble", host:TakePrinted())
		assert.are.same({}, host.errors)
	end)

	it("flags a win the raid import carries, with the item's link once the game knows it", function()
		local host, ns, gargul = start()
		_G.C_Item.GetItemInfo = function(itemId)
			return "Gloves", "[Site Gloves " .. itemId .. "]"
		end
		ns.db.char.session.import = {
			bis = {
				tierStartsAt = 0,
				used = { { name = ME, wins = { { slot = "hands", itemId = GLOVES_TOKEN, at = 1797900000 } } } },
				corrected = {},
			},
		}
		gargul.start(GLOVES)
		gargul.roll(ME, 101)
		assert.matches("already used BIS for hands: %[Site Gloves 279036%]", host:TakePrinted())
		assert.are.same({}, host.errors)
	end)

	it("sees a win from earlier the same night", function()
		local host, _, gargul = start()
		gargul.start(GLOVES_TOKEN)
		gargul.roll(ME, 101)
		assert.are.equal("", host:TakePrinted())
		gargul.DB.history = wonGloves()
		gargul.start(GLOVES)
		gargul.roll(ME, 101)
		assert.matches("already used BIS for hands", host:TakePrinted())
	end)

	it("flags again on the next item", function()
		local host, _, gargul = start({ history = wonGloves() })
		gargul.start(GLOVES)
		gargul.roll(ME, 101)
		gargul.start(GLOVES)
		gargul.roll(ME, 101)
		assert.are.equal(2, #host.notices)
	end)

	it("stays quiet for a mainspec roll", function()
		local host, _, gargul = start({ history = wonGloves() })
		gargul.start(GLOVES)
		gargul.roll(ME, 100)
		gargul.fire("GL.ROLLOFF_STOPPED")
		assert.are.equal("", host:TakePrinted())
	end)

	it("tells the raid leader and the roller, not everyone", function()
		for _, case in ipairs({
			{ options = { awards = false }, notices = 0 },
			{ options = { awards = false, leader = true }, notices = 1 },
			{ options = { awards = false, user = ME }, notices = 1 },
			{ options = { awards = false, user = "Bram Moon" }, notices = 0 },
		}) do
			case.options.history = wonGloves()
			local host, _, gargul = start(case.options)
			gargul.start(GLOVES)
			gargul.roll(ME, 101)
			assert.are.equal(case.notices, #host.notices)
		end
	end)

	it("says once when Gargul doesn't track /roll 101", function()
		local host, _, gargul = start({ brackets = { { "MS", 1, 100, 1 } } })
		gargul.start(GLOVES)
		assert.matches("isn't tracking BIS rolls", host:TakePrinted())
		gargul.start(GLOVES)
		assert.are.equal("", host:TakePrinted())
	end)

	it("says when it couldn't check an item", function()
		local host, _, gargul = start({ history = wonGloves() })
		gargul.start(UNKNOWN_ITEM)
		gargul.roll(ME, 101)
		gargul.fire("GL.ROLLOFF_STOPPED")
		assert.matches("Couldn't check BIS rolls", host:TakePrinted())
	end)

	it("says when an award is a repeat, but not an old one or a mainspec one", function()
		local host, _, gargul = start({ history = wonGloves() })
		local function award(max, age)
			gargul.fire("GL.ITEM_AWARDED", {
				checksum = "b",
				itemID = GLOVES,
				itemLink = "[Gemcutter's Grips]",
				awardedTo = ME,
				timestamp = time() - age,
				Rolls = { roll(ME, max) },
			})
			return host:TakePrinted()
		end
		assert.matches("Repeat BIS win: Bram Ble won %[Gemcutter's Grips%] with BIS", award(101, 1))
		assert.are.equal(1, #host.notices)
		assert.are.equal("", award(101, 86400))
		assert.are.equal("", award(100, 1))
		assert.are.same({}, host.errors)
	end)

	it("can be turned off", function()
		local host, ns, gargul = start({ history = wonGloves() })
		ns.db.profile.bisAlert = false
		gargul.start(GLOVES)
		gargul.roll(ME, 101)
		assert.are.equal("", host:TakePrinted())
	end)

	it("does nothing without Gargul", function()
		local host, ns = start({ without = true })
		assert.are.same({}, host.errors)
		assert.are.equal("NO_ROLL_OFF", ns.Executor:Execute("bis-check").error.code)
	end)
end)
