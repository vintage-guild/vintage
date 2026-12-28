--------------------------------------------------------------------------------
-- Vintage Bridge: the BIS check inside Gargul's own screens
-- For whoever runs the loot, with BIS enforcement on. Gargul opens its tables to other
-- addons but has no hook for these, so this wraps four of its functions: its sorted rolls
-- (a BIS roll for a used slot goes last, marked) and the three ways to pick a winner (its
-- roll window, its award window, and changing an award). A repeat BIS win is held, and
-- listeners hear "bis-award-held"; the bis-award-answer action goes on with it or drops it.
-- Every wrapper falls back to Gargul's own function: a fault here must never stop loot.
--------------------------------------------------------------------------------

local ADDON_NAME, ns = ...

local Core = ns.Core
local Result = Core.Result

local GargulLoot = { held = nil, allowed = nil, warnedVersion = false }
ns.GargulLoot = GargulLoot

local function report(what, err)
	geterrorhandler()(string.format("%s: Gargul %s failed: %s", ADDON_NAME, what, tostring(err)))
end

local function awardKey(itemId, winner)
	return tostring(itemId) .. "@" .. tostring(Core.BisSlots.NameKey(winner))
end

local function itemIdOf(link)
	return type(link) == "string" and tonumber(link:match("item:(%d+)")) or nil
end

--- The current roll-off's rolls when it is for this item.
local function rollsFor(itemId)
	local rollOff = ns.Gargul:RollOff()
	return rollOff and rollOff.itemID == itemId and rollOff.Rolls or {}
end

--- Whether the loot master hasn't awarded this item yet, for Gargul's "you still need to award"
--- reminder: it counts pressing Award as done.
local function setAwarded(done)
	local window = ns.Gargul.Addon().MasterLooterUI
	if type(window) == "table" and window.awardedCurrentItem ~= nil then
		window.awardedCurrentItem = done
	end
end

--- Holds an award that would be a repeat BIS win, and asks.
---@param entry table shaped like Gargul's awards
---@param proceed function makes the award in Gargul
---@param fromRolls boolean
---@return boolean held
function GargulLoot:Hold(entry, proceed, fromRolls)
	local wins, slot = ns.Gargul:Repeat(entry)
	if not wins then
		return false
	end
	self.held = { proceed = proceed, key = awardKey(entry.itemID, entry.awardedTo), fromRolls = fromRolls }
	if fromRolls then
		setAwarded(false)
	end
	ns.Executor:Notify(
		"bis-award-held",
		Result.success({
			player = entry.awardedTo,
			slot = slot,
			wins = wins,
			link = entry.itemLink,
			itemId = entry.itemID,
		})
	)
	return true
end

--- Goes on with the held award, or drops it.
---@param confirm boolean
---@return table ActionResult
function GargulLoot:Answer(confirm)
	local held = self.held
	self.held = nil
	if not held then
		return Result.error("NOTHING_HELD", "No award is waiting", "Award the item again in Gargul")
	end
	if not confirm then
		return Result.success({ awarded = false }, "Not awarded")
	end
	self.allowed = held.key
	if held.fromRolls then
		setAwarded(true)
	end
	local ok, err = pcall(held.proceed)
	if not ok then
		report("award", err)
		return Result.error("GARGUL_FAILED", "Gargul couldn't make the award", "Award it again in Gargul")
	end
	return Result.success({ awarded = true })
end

--- Whether this award is the one just allowed, once.
---@param entry table one of Gargul's awards
---@return boolean
function GargulLoot:TakeAllowed(entry)
	if self.allowed ~= awardKey(entry.itemID, entry.awardedTo) then
		return false
	end
	self.allowed = nil
	return true
end

--- Wraps one of Gargul's award functions. entryOf(self, ...) says what it is about to award, or
--- nil to stay out of it.
local function guard(owner, name, fromRolls, entryOf)
	if type(owner) ~= "table" or type(owner[name]) ~= "function" then
		return false
	end
	local original = owner[name]
	owner[name] = function(...)
		if not ns.db.profile.bisEnforce then
			return original(...)
		end
		local args, count = { ... }, select("#", ...)
		local ok, held = pcall(function()
			local entry = entryOf(unpack(args, 1, count))
			return entry ~= nil
				and GargulLoot:Hold(entry, function()
					original(unpack(args, 1, count))
				end, fromRolls)
		end)
		if not ok then
			GargulLoot.held = nil
			report(name .. " check", held)
		elseif held then
			return nil
		end
		return original(...)
	end
	return true
end

local function award(itemLink, winner, rolls, bracket)
	local itemId = itemIdOf(itemLink)
	if not itemId or type(winner) ~= "string" then
		return nil
	end
	bracket = type(bracket) == "table" and bracket or {}
	return {
		itemID = itemId,
		itemLink = itemLink,
		awardedTo = winner,
		Rolls = rolls or rollsFor(itemId),
		winningRollType = bracket[1],
		OS = bracket[5] == true,
		timestamp = time(),
	}
end

--- Marks the used slots' BIS rolls in Gargul's sorted rolls.
local function guardRolls(rollOff, note)
	if type(rollOff) ~= "table" or type(rollOff.buildSortedRollData) ~= "function" then
		return false
	end
	local original = rollOff.buildSortedRollData
	rollOff.buildSortedRollData = function(...)
		local rows = original(...)
		if not ns.db.profile.bisEnforce or type(rows) ~= "table" then
			return rows
		end
		local ok, sorted = pcall(function()
			local result = ns.Gargul:Check()
			if not result.success or #result.data.flags == 0 then
				return rows
			end
			return Core.BisSlots.Sink(rows, ns.Gargul:RollOff().Rolls, result.data.flags, note)
		end)
		if not ok then
			report("roll list check", sorted)
			return rows
		end
		return sorted
	end
	return true
end

--- Wraps Gargul's functions. Called once at login, after Gargul has loaded (OptionalDeps).
function GargulLoot:Initialize()
	local gargul = ns.Gargul.Addon()
	if not gargul then
		return
	end
	local L = LibStub("AceLocale-3.0"):GetLocale(ADDON_NAME)
	local interface = type(gargul.Interface) == "table" and gargul.Interface or {}

	local wrapped = guardRolls(gargul.RollOff, "|cffff4040" .. L["BIS used"] .. "|r")
	wrapped = guard(gargul.RollOff, "award", true, function(rollOff, roller, itemLink, bracket)
		local current = rollOff.CurrentRollOff or {}
		return award(itemLink or current.itemLink, roller, current.Rolls, bracket)
	end) and wrapped
	wrapped = guard(interface.Award, "confirmAward", false, function(window, winner)
		return award(window:itemLink(), winner)
	end) and wrapped
	wrapped = guard(gargul.AwardedLoot, "editWinner", false, function(_, checksum, winner)
		local entry = (ns.Gargul:History() or {})[checksum]
		if type(entry) ~= "table" or Core.BisSlots.SamePerson(entry.awardedTo, winner) then
			return nil
		end
		local changed = {}
		for key, value in pairs(entry) do
			changed[key] = value
		end
		changed.awardedTo = winner
		return changed
	end) and wrapped
	self.complete = wrapped

	local events = gargul.Events
	if type(events) == "table" and type(events.register) == "function" then
		pcall(events.register, events, "Vintage.Loot.Started", "GL.ROLLOFF_STARTED", function()
			-- Gargul takes the rolls from its current roll-off, so a held award ends with it.
			if self.held then
				self.held = nil
				ns.Executor:Notify("bis-award-dropped", Result.success({}))
			end
			if ns.db.profile.bisEnforce and not self.complete and not self.warnedVersion then
				self.warnedVersion = true
				ns.Executor:Notify("bis-gargul-changed", Result.success({}))
			end
		end)
	end
end

return GargulLoot
