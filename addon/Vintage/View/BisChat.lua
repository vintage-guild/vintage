--------------------------------------------------------------------------------
-- Vintage View: what BIS enforcement says in chat
-- The raid chat line after a BIS roll on a used slot, and the whisper that answers
-- "bis-rolls". Both come from the player, so each starts with [Vintage].
--------------------------------------------------------------------------------

local ADDON_NAME, ns = ...

local L = LibStub("AceLocale-3.0"):GetLocale(ADDON_NAME)

local BisChat = {}
ns.BisChat = BisChat

-- The game's limit for one chat line, in bytes. An item link counts whole.
local MAX_BYTES = 255

-- One slot each here, where the alert says "weapons" for any of them.
local WEAPON_NAMES = {
	weapon = L["weapons"],
	["main-hand"] = L["main hand"],
	["off-hand"] = L["off hand"],
	["one-hand"] = L["one-hand"],
	["two-hand"] = L["two-hand"],
}

local function send(text, target)
	local result = ns.Executor:Execute("chat-send", { text = text, target = target })
	if not result.success then
		ns.Vintage:Print(string.format(L["Couldn't say this in chat (%s): %s"], result.error.message, text))
	end
	return result.success
end

--- A win's link, or only its name when links would make the line too long.
local function winText(win, plain)
	local item = win.link
	if not item then
		return nil
	end
	if plain then
		item = item:match("|h(%[.-%])|h") or item
	end
	return win.when and string.format("%s (%s)", item, win.when) or item
end

local function flagText(data, plain)
	local wins = {}
	for _, win in ipairs(data.wins) do
		wins[#wins + 1] = winText(win, plain)
	end
	local slot = ns.BisAlert.SLOT_NAMES[data.slot] or data.slot
	if #wins == 0 or plain == "none" then
		return string.format(L["[Vintage] %s already used BIS for %s."], data.player, slot)
	end
	return string.format(L["[Vintage] %s already used BIS for %s on %s."], data.player, slot, table.concat(wins, ", "))
end

local function rollsText(rolls)
	local parts = {}
	for index, roll in ipairs(rolls or {}) do
		local range = roll.min == 1 and tostring(roll.max) or string.format("%d-%d", roll.min, roll.max)
		parts[index] = string.format("%s (%s)", range, roll.label)
	end
	return #parts > 0 and " " .. string.format(L["Please roll %s."], table.concat(parts, L[" or "])) or ""
end

--- "[Vintage] Mina Vale already used BIS for head on [Crown] (Dec 14). Please roll 100 (MS) or 99 (OS)."
function BisChat:Reply(data)
	local rolls = rollsText(data.rolls)
	for _, plain in ipairs({ false, true, "none" }) do
		local text = flagText(data, plain) .. rolls
		if #text <= MAX_BYTES or plain == "none" then
			send(text)
			return
		end
	end
end

local function slotsText(entries)
	local names = {}
	for index, entry in ipairs(entries) do
		local name = WEAPON_NAMES[entry.slot] or ns.BisAlert.SLOT_NAMES[entry.slot] or entry.slot
		names[index] = entry.left and string.format(L["%s (%d left)"], name, entry.left) or name
	end
	return table.concat(names, ", ")
end

--- Whispers someone the slots they can and can't roll BIS on.
function BisChat:Answer(data)
	local partly = false
	for _, entry in ipairs(data.open) do
		partly = partly or entry.left ~= nil
	end
	local lines = {}
	if #data.used == 0 and not partly then
		lines[1] = L["[Vintage] You haven't used BIS this tier. You can roll it on every slot."]
	else
		lines[1] = #data.open > 0 and string.format(L["[Vintage] You can roll BIS on: %s."], slotsText(data.open))
			or L["[Vintage] You have used BIS on every slot this tier."]
		if #data.used > 0 and #data.open > 0 then
			lines[2] = string.format(L["[Vintage] BIS already used: %s."], slotsText(data.used))
		end
	end
	if not data.hasRecord then
		lines[#lines + 1] = L["[Vintage] The website's BIS record isn't loaded, so earlier wins may be missing."]
	end
	for _, line in ipairs(lines) do
		if not send(line, data.target) then
			return
		end
	end
end

--- Starts listening. Called once at login.
function BisChat:Initialize()
	ns.Executor:Subscribe(function(name, result)
		if name == "bis-reply" then
			self:Reply(result.data)
		elseif name == "bis-asked" then
			self:Answer(result.data)
		elseif name == "bis-no-record" then
			ns.Vintage:Print(
				L["BIS wins from the website aren't loaded, so earlier wins may be missed. Import this raid's string."]
			)
		elseif name == "bis-gargul-changed" then
			ns.Vintage:Print(
				L["This version of Gargul doesn't let Vintage ask before a repeat BIS award. The BIS alerts still work."]
			)
		end
	end)
end

return BisChat
