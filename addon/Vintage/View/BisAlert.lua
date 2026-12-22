--------------------------------------------------------------------------------
-- Vintage View: the BIS alert
-- Says when someone rolls BIS for a slot they have already won with BIS: on screen
-- and in chat, for this player only (Bridge/Gargul.lua decides who hears it).
--------------------------------------------------------------------------------

local ADDON_NAME, ns = ...

local L = LibStub("AceLocale-3.0"):GetLocale(ADDON_NAME)

local BisAlert = {}
ns.BisAlert = BisAlert

local SLOT_NAMES = {
	head = L["head"],
	neck = L["neck"],
	shoulder = L["shoulders"],
	back = L["back"],
	chest = L["chest"],
	wrist = L["wrists"],
	hands = L["hands"],
	waist = L["waist"],
	legs = L["legs"],
	feet = L["feet"],
	finger = L["rings"],
	trinket = L["trinkets"],
	ranged = L["ranged"],
	["main-hand"] = L["weapons"],
	["off-hand"] = L["weapons"],
	["one-hand"] = L["weapons"],
	["two-hand"] = L["weapons"],
}

local function itemText(link, itemId)
	return link or string.format(L["item %s"], tostring(itemId))
end

local function winsText(wins)
	local parts = {}
	for index, win in ipairs(wins) do
		local item = itemText(win.link, win.itemId)
		parts[index] = win.when and string.format("%s (%s)", item, win.when) or item
	end
	return table.concat(parts, ", ")
end

function BisAlert:Flag(data)
	local text = string.format(
		L["%s already used BIS for %s: %s"],
		data.player,
		SLOT_NAMES[data.slot] or data.slot,
		winsText(data.wins)
	)
	ns.Vintage:Print(text)
	ns.Gargul:Notice(text)
end

function BisAlert:Repeat(data)
	local text = string.format(
		L["Undo this award: %s won %s with BIS, but already used BIS for %s: %s"],
		data.player,
		itemText(data.link, data.itemId),
		SLOT_NAMES[data.slot] or data.slot,
		winsText(data.wins)
	)
	ns.Vintage:Print(text)
	ns.Gargul:Notice(text)
end

function BisAlert:Summary(data)
	local item = itemText(data.link, data.itemId)
	if data.slot == nil then
		ns.Vintage:Print(string.format(L["Couldn't check BIS rolls on %s: the game doesn't know its slot yet."], item))
		return
	end
	local names = {}
	for index, flag in ipairs(data.flags) do
		names[index] = flag.player
	end
	ns.Vintage:Print(string.format(L["Can't win %s with BIS: %s"], item, table.concat(names, ", ")))
end

--- Starts listening. Called once at login.
function BisAlert:Initialize()
	ns.Executor:Subscribe(function(name, result)
		if name == "bis-flag" then
			self:Flag(result.data)
		elseif name == "bis-repeat" then
			self:Repeat(result.data)
		elseif name == "bis-summary" then
			self:Summary(result.data)
		elseif name == "bis-range-missing" then
			ns.Vintage:Print(
				L["Gargul isn't tracking BIS rolls. In its Roll Tracking settings, add BIS with minimum 1 and maximum 101."]
			)
		end
	end)
end

return BisAlert
