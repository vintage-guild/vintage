--------------------------------------------------------------------------------
-- Vintage Core: one BIS win per slot
-- The guild rolls in Gargul: /roll 101 is BIS, 100 mainspec, 99 offspec. A raider
-- may win one item per gear slot with a BIS roll (two rings, two trinkets). This
-- reads Gargul's award history and the wins the raid import carries from the website,
-- and says which BIS rolls on an item are for a slot the raider has already used.
-- Pure: the Bridge passes in Gargul's tables, the import's `bis`, and a function for
-- an item's slot.
--------------------------------------------------------------------------------

local _, ns = ...

local Core = ns.Core

local BisSlots = {}
Core.BisSlots = BisSlots

--- The range of a BIS roll. The range decides, not Gargul's label, which each master looter
--- types for themselves.
BisSlots.MIN, BisSlots.MAX = 1, 101

-- Equip locations → the slot names of libs/loot-table. Bags, shirts, and tabards aren't here:
-- the rule doesn't cover them.
local SLOTS = {
	INVTYPE_HEAD = "head",
	INVTYPE_NECK = "neck",
	INVTYPE_SHOULDER = "shoulder",
	INVTYPE_CLOAK = "back",
	INVTYPE_CHEST = "chest",
	INVTYPE_ROBE = "chest",
	INVTYPE_WRIST = "wrist",
	INVTYPE_HAND = "hands",
	INVTYPE_WAIST = "waist",
	INVTYPE_LEGS = "legs",
	INVTYPE_FEET = "feet",
	INVTYPE_FINGER = "finger",
	INVTYPE_TRINKET = "trinket",
	INVTYPE_WEAPONMAINHAND = "main-hand",
	INVTYPE_WEAPONOFFHAND = "off-hand",
	INVTYPE_SHIELD = "off-hand",
	INVTYPE_HOLDABLE = "off-hand",
	INVTYPE_WEAPON = "one-hand",
	INVTYPE_2HWEAPON = "two-hand",
	INVTYPE_RANGED = "ranged",
	INVTYPE_RANGEDRIGHT = "ranged",
	INVTYPE_THROWN = "ranged",
	INVTYPE_RELIC = "ranged",
}

local CAPACITY = { finger = 2, trinket = 2 }

local WEAPONS = { ["main-hand"] = true, ["off-hand"] = true, ["one-hand"] = true, ["two-hand"] = true }

--- The slot an item uses. A tier token uses its set piece's slot.
---@param itemId any
---@param equipLoc any the client's INVTYPE_ name, or nil while it doesn't know the item
---@return string|false|nil slot, false for an item the rule doesn't cover, nil when unknown
function BisSlots.Slot(itemId, equipLoc)
	local token = Core.Tokens.Slot(itemId)
	if token then
		return token
	end
	if type(equipLoc) ~= "string" then
		return nil
	end
	return SLOTS[equipLoc] or false
end

--- One spelling per person: lower case, and "First-Last" as "First Last".
local function nameKey(name)
	if type(name) ~= "string" or name == "" then
		return nil
	end
	return (string.lower(name):gsub("%-", " "))
end

BisSlots.NameKey = nameKey

--- Whether two names are the same person's.
---@return boolean
function BisSlots.SamePerson(a, b)
	local key = nameKey(a)
	return key ~= nil and key == nameKey(b)
end

local function isBis(roll)
	return type(roll) == "table" and roll.min == BisSlots.MIN and roll.max == BisSlots.MAX
end

--- Whether an award was won with a BIS roll. Gargul's winningRollType is missing on awards other
--- raiders made, and stale after an award is given to someone else, so it only settles which of
--- the winner's own rolls won.
---@param entry any one of Gargul's awards
---@return boolean
function BisSlots.WonWithBis(entry)
	if type(entry) ~= "table" or entry.OS == true or type(entry.Rolls) ~= "table" then
		return false
	end
	local winner = nameKey(entry.awardedTo)
	if not winner then
		return false
	end
	local rolledBis = false
	local typed, typedBis = false, false
	for _, roll in ipairs(entry.Rolls) do
		if type(roll) == "table" and nameKey(roll.player) == winner then
			rolledBis = rolledBis or isBis(roll)
			if entry.winningRollType ~= nil and roll.classification == entry.winningRollType then
				typed = true
				typedBis = typedBis or isBis(roll)
			end
		end
	end
	if typed then
		return typedBis
	end
	return rolledBis
end

local function addCandidate(candidates, name, candidate)
	local key = nameKey(name)
	if key then
		candidates[key] = candidates[key] or {}
		candidates[key][#candidates[key] + 1] = candidate
	end
end

--- The website and Gargul know an award by the same item and second.
local function awardKey(itemId, at)
	return tostring(itemId) .. "@" .. tostring(at)
end

--- Adds the website's wins, and returns the awards it settles: those wins, and the ones an
--- officer corrected there.
local function addSiteWins(candidates, site)
	local settled, order = {}, 0
	for _, raider in ipairs(site.used) do
		for _, win in ipairs(raider.wins) do
			order = order + 1
			settled[awardKey(win.itemId, win.at)] = true
			addCandidate(candidates, raider.name, {
				at = win.at,
				source = 0,
				order = order,
				win = { itemId = win.itemId, at = win.at, slot = win.slot },
			})
		end
	end
	for _, award in ipairs(site.corrected) do
		settled[awardKey(award.itemId, award.at)] = true
	end
	return settled
end

--- What an award and a retry of its trade share: the item, the winner, and every roll.
---@return string|nil
local function rollOffKey(entry)
	local winner = nameKey(entry.awardedTo)
	if not winner or #entry.Rolls == 0 then
		return nil
	end
	local parts = { tostring(entry.itemID), winner }
	for _, roll in ipairs(entry.Rolls) do
		if type(roll) ~= "table" or type(roll.time) ~= "number" then
			return nil
		end
		parts[#parts + 1] = table.concat({
			tostring(nameKey(roll.player)),
			tostring(roll.amount),
			tostring(roll.max),
			tostring(roll.time),
		}, "/")
	end
	return table.concat(parts, "|")
end

local function isEarlier(a, b)
	if a.timestamp ~= b.timestamp then
		return (a.timestamp or 0) < (b.timestamp or 0)
	end
	return tostring(a.checksum) < tostring(b.checksum)
end

--- Whether Gargul recorded an award again because its trade was retried: the same rolls, and no
--- item id, which Gargul gives to one award only. Two copies won in one roll-off have an id each.
---@param entry table a BIS award
---@param history table
---@return boolean
local function isRetry(entry, history)
	local key = rollOffKey(entry)
	if not key then
		return false
	end
	for _, other in pairs(history) do
		if other ~= entry and BisSlots.WonWithBis(other) and rollOffKey(other) == key then
			local sameId = entry.itemGUID == other.itemGUID
			if (not entry.itemGUID and other.itemGUID) or (sameId and isEarlier(other, entry)) then
				return true
			end
		end
	end
	return false
end

--- Same oldest-first order as the website's bisLedger: timestamp, then ref (checksum).
--- A win already accepted by the website comes before an unsettled Gargul award at the same second.
local function compareCandidate(a, b)
	if a.at ~= b.at then
		return a.at < b.at
	end
	if a.source ~= b.source then
		return a.source < b.source
	end
	if a.source == 0 then
		return a.order < b.order
	end
	if a.ref ~= b.ref then
		return a.ref < b.ref
	end
	return a.key < b.key
end

--- Everyone's counted BIS wins, oldest first, skipping repeats in order as the website's
--- bisLedger does. With the website's, only this tier's awards count, and Gargul adds what the
--- website doesn't have yet.
---@param history table|nil Gargul's AwardHistory, { [checksum] = award }
---@param slotOf function itemId → slot, false, or nil (BisSlots.Slot)
---@param site table|nil the raid import's `bis`
---@return table wins { [nameKey] = { { itemId, link, at, slot }, ... } }, number unknown wins whose slot isn't known
function BisSlots.Wins(history, slotOf, site)
	local candidates, unknown = {}, 0
	local settled = site and addSiteWins(candidates, site) or {}
	local since = site and site.tierStartsAt or 0
	history = type(history) == "table" and history or {}
	for key, entry in pairs(history) do
		local at = type(entry) == "table" and type(entry.timestamp) == "number" and entry.timestamp or 0
		local counts = at >= since and BisSlots.WonWithBis(entry) and not settled[awardKey(entry.itemID, at)]
		if counts and not isRetry(entry, history) then
			local slot = slotOf(entry.itemID)
			if slot then
				addCandidate(candidates, entry.awardedTo, {
					at = at,
					source = 1,
					ref = entry.checksum ~= nil and tostring(entry.checksum) or tostring(key),
					key = tostring(key),
					win = {
						itemId = entry.itemID,
						link = type(entry.itemLink) == "string" and entry.itemLink or nil,
						at = at,
						slot = slot,
					},
				})
			elseif slot == nil then
				unknown = unknown + 1
			end
		end
	end
	local wins = {}
	for person, list in pairs(candidates) do
		table.sort(list, compareCandidate)
		local counted = {}
		for _, candidate in ipairs(list) do
			if not BisSlots.Conflict(counted, candidate.win.slot) then
				counted[#counted + 1] = candidate.win
			end
		end
		wins[person] = counted
	end
	return wins, unknown
end

--- Whether a weapon still fits beside the ones won: a two-hander takes both hands, a one-hander
--- whichever is free.
local function weaponFits(won, slot)
	local main, off, either = 0, 0, 0
	for _, win in ipairs(won) do
		if win.slot == "two-hand" then
			main, off = 1, 1
		elseif win.slot == "main-hand" then
			main = 1
		elseif win.slot == "off-hand" then
			off = 1
		else
			either = either + 1
		end
	end
	local used = main + off + either
	if slot == "two-hand" then
		return used == 0
	elseif slot == "main-hand" then
		return main == 0 and used < 2
	elseif slot == "off-hand" then
		return off == 0 and used < 2
	end
	return used < 2
end

--- The earlier BIS wins that use up a slot, or nil when the slot is still free.
---@param won table[]|nil one person's wins
---@param slot string
---@return table[]|nil
function BisSlots.Conflict(won, slot)
	local same = {}
	for _, win in ipairs(won or {}) do
		if win.slot == slot or (WEAPONS[win.slot] and WEAPONS[slot]) then
			same[#same + 1] = win
		end
	end
	local fits
	if WEAPONS[slot] then
		fits = weaponFits(same, slot)
	else
		fits = #same < (CAPACITY[slot] or 1)
	end
	if fits then
		return nil
	end
	return same
end

-- The slots a raider can ask about, in the order the reply names them.
local ASKED = {
	"head",
	"neck",
	"shoulder",
	"back",
	"chest",
	"wrist",
	"hands",
	"waist",
	"legs",
	"feet",
	"finger",
	"trinket",
	"main-hand",
	"off-hand",
	"one-hand",
	"two-hand",
	"ranged",
}

--- Which slots one person can still roll BIS on, and which they can't. The four weapon slots
--- count as "weapon" while they are all free or all used.
---@param won table[]|nil their wins (BisSlots.Wins)
---@return table { open = { { slot, left? } }, used = { { slot } } } left when some of a pair is used
function BisSlots.Status(won)
	local status = { open = {}, used = {} }
	local count = {}
	for _, win in ipairs(won or {}) do
		count[win.slot] = (count[win.slot] or 0) + 1
	end
	local openWeapons = 0
	for slot in pairs(WEAPONS) do
		if not BisSlots.Conflict(won, slot) then
			openWeapons = openWeapons + 1
		end
	end
	local together = openWeapons == 0 or openWeapons == 4
	for _, slot in ipairs(ASKED) do
		local list = BisSlots.Conflict(won, slot) and status.used or status.open
		if not (WEAPONS[slot] and together) then
			local left = CAPACITY[slot] and count[slot] and CAPACITY[slot] - count[slot] or nil
			list[#list + 1] = { slot = slot, left = left and left > 0 and left or nil }
		elseif slot == "main-hand" then
			list[#list + 1] = { slot = "weapon" }
		end
	end
	return status
end

local COMMANDS = {
	bis = true,
	bisroll = true,
	bisrolls = true,
	bisslot = true,
	bisslots = true,
	mybis = true,
	mybisrolls = true,
}

--- Whether a whisper asks for the sender's BIS slots: "bis-rolls", "!bis rolls", "BIS slots?".
--- The whole message has to be the question, so a sentence that mentions BIS isn't one.
---@param text any
---@return boolean
function BisSlots.IsQuestion(text)
	if type(text) ~= "string" or #text > 30 then
		return false
	end
	return COMMANDS[(text:lower():gsub("[%s%p]", ""))] == true
end

--- The rolls a raider can make instead of BIS, from Gargul's roll ranges.
---@param brackets any { { label, min, max, ... }, ... }
---@return table[] { { label, min, max } } in Gargul's order
function BisSlots.OtherRolls(brackets)
	local rolls = {}
	for _, bracket in ipairs(type(brackets) == "table" and brackets or {}) do
		local low, high = tonumber(bracket[2]), tonumber(bracket[3])
		if low and high and not (low == BisSlots.MIN and high == BisSlots.MAX) then
			rolls[#rolls + 1] = { label = tostring(bracket[1]), min = low, max = high }
		end
	end
	return rolls
end

--- Moves the BIS rolls of flagged players to the end of Gargul's sorted rolls, each with a note.
---@param rows table[] Gargul's rows { player, classification, sortPriority, rollNotes }
---@param rolls table[] the roll-off's rolls
---@param flags table[] BisSlots.Check's flags
---@param note string
---@return table[]
function BisSlots.Sink(rows, rolls, flags, note)
	local used, labels = {}, {}
	for _, flag in ipairs(flags) do
		used[nameKey(flag.player)] = true
	end
	for _, roll in ipairs(rolls) do
		if isBis(roll) then
			labels[tostring(roll.classification)] = true
		end
	end
	local kept, sunk = {}, {}
	for _, row in ipairs(rows) do
		if used[nameKey(row.player) or ""] and labels[tostring(row.classification)] then
			-- Gargul's table sorts by this again, lowest first.
			row.sortPriority = 100000
			row.rollNotes = row.rollNotes or {}
			table.insert(row.rollNotes, 1, note)
			sunk[#sunk + 1] = row
		else
			kept[#kept + 1] = row
		end
	end
	for _, row in ipairs(sunk) do
		kept[#kept + 1] = row
	end
	return kept
end

--- Checks an item's rolls: who rolled BIS for a slot they have already used.
---@param context table { history, itemId, rolls, slotOf, site }
---@return table { slot, bisRolls, unknownWins, flags = { { player, wins } } } flags in roll order, one per person
function BisSlots.Check(context)
	local slot = context.slotOf(context.itemId)
	local check = { slot = slot, bisRolls = 0, unknownWins = 0, flags = {} }
	local rolls = type(context.rolls) == "table" and context.rolls or {}
	for _, roll in ipairs(rolls) do
		if isBis(roll) and nameKey(roll.player) then
			check.bisRolls = check.bisRolls + 1
		end
	end
	if not slot or check.bisRolls == 0 then
		return check
	end
	local wins, unknown = BisSlots.Wins(context.history, context.slotOf, context.site)
	check.unknownWins = unknown
	local seen = {}
	for _, roll in ipairs(rolls) do
		local key = isBis(roll) and nameKey(roll.player)
		if key and not seen[key] then
			seen[key] = true
			local used = BisSlots.Conflict(wins[key], slot)
			if used then
				check.flags[#check.flags + 1] = { player = roll.player, wins = used }
			end
		end
	end
	return check
end

--- The earlier BIS wins that make an award a repeat, or nil when the award is fine.
---@param history table|nil Gargul's AwardHistory; may already hold the award
---@param entry any the award
---@param slotOf function itemId → slot, false, or nil (BisSlots.Slot)
---@param site table|nil the raid import's `bis`
---@return table[]|nil wins, string|nil slot
function BisSlots.Repeat(history, entry, slotOf, site)
	if not BisSlots.WonWithBis(entry) then
		return nil
	end
	local slot = slotOf(entry.itemID)
	if not slot then
		return nil
	end
	local others = {}
	for key, other in pairs(type(history) == "table" and history or {}) do
		if other ~= entry and not (entry.checksum ~= nil and key == entry.checksum) then
			others[key] = other
		end
	end
	if isRetry(entry, others) then
		return nil
	end
	local won = {}
	for _, win in ipairs(BisSlots.Wins(others, slotOf, site)[nameKey(entry.awardedTo)] or {}) do
		-- The website may hold this very award already.
		if not (win.itemId == entry.itemID and win.at == entry.timestamp) then
			won[#won + 1] = win
		end
	end
	local used = BisSlots.Conflict(won, slot)
	return used, used and slot or nil
end

--- Whether Gargul's roll ranges include BIS. Without it Gargul drops every /roll 101 unseen.
---@param brackets any { { label, min, max, ... }, ... }
---@return boolean
function BisSlots.TracksBis(brackets)
	for _, bracket in pairs(type(brackets) == "table" and brackets or {}) do
		if type(bracket) == "table" and bracket[2] == BisSlots.MIN and bracket[3] == BisSlots.MAX then
			return true
		end
	end
	return false
end

return BisSlots
