--------------------------------------------------------------------------------
-- Vintage Bridge: Gargul's rolls
-- The guild rolls for loot in Gargul. This follows its roll-offs and checks each
-- BIS roll and BIS award against the BIS wins in Gargul's own award history and in the raid
-- import from the website (Core.BisSlots), then
-- tells listeners: "bis-flag" for a roll on a used slot, "bis-repeat" for an award on one, "bis-summary" when rolling
-- ends, "bis-range-missing" when Gargul isn't set up to see /roll 101. For whoever runs the
-- loot with BIS enforcement on: "bis-reply" answers a flagged roll in raid chat, and
-- "bis-no-record" says the website's wins aren't loaded. Nothing happens without Gargul, and
-- nothing here writes to it; Bridge/GargulLoot.lua holds what changes Gargul's own screens.
--------------------------------------------------------------------------------

local _, ns = ...

local Core = ns.Core
local Result = Core.Result

-- Gargul also announces awards it receives from others, which can be old ones catching up.
local NEW_AWARD_SECONDS = 300

local Gargul = { flagged = {}, rolls = nil, warnedRange = false, warnedRecord = false }
ns.Gargul = Gargul

--- Gargul opens itself to other addons as a global, but documents no API: check what's used.
local function addon()
	local gargul = rawget(_G, "Gargul")
	return type(gargul) == "table" and gargul or nil
end
Gargul.Addon = addon

--- Gargul's award history, { [checksum] = award }: this character's awards, and those sent by
--- whoever awarded loot in raids it was in.
---@return table|nil
function Gargul:History()
	local gargul = addon()
	local db = gargul and gargul.DB
	if type(db) ~= "table" or type(db.get) ~= "function" then
		return nil
	end
	local ok, history = pcall(db.get, db, "AwardHistory")
	return ok and type(history) == "table" and history or nil
end

--- The roll-off now, or the last one: itemID, itemLink, Rolls, SupportedRolls.
---@return table|nil
function Gargul:RollOff()
	local gargul = addon()
	local current = gargul and type(gargul.RollOff) == "table" and gargul.RollOff.CurrentRollOff
	return type(current) == "table" and current or nil
end

--- Whether this player started the roll-off, and so awards the item.
---@return boolean
function Gargul:StartedByMe()
	local gargul = addon()
	local rollOff = gargul and gargul.RollOff
	if type(rollOff) ~= "table" or type(rollOff.startedByMe) ~= "function" then
		return false
	end
	local ok, mine = pcall(rollOff.startedByMe, rollOff)
	return ok and mine == true
end

--- An item's slot under the BIS rule (Core.BisSlots.Slot).
---@param itemId any
---@return string|false|nil
function Gargul.SlotOf(itemId)
	return Core.BisSlots.Slot(itemId, ns.Context:ItemEquipLoc(itemId))
end

--- The BIS wins the imported raid carries from the website, if there is an import that has them.
local function siteWins()
	local session = ns.Context:BuildSessionContext().session
	return session and session.import and session.import.bis or nil
end
Gargul.SiteWins = siteWins

--- Fills in what a message shows of each win: its date, and a link for one from the website.
local function describe(wins)
	for _, win in ipairs(wins) do
		win.link = win.link or ns.Context:ItemLink(win.itemId)
		win.when = win.at > 0 and date("%b %d", win.at) or nil
	end
end

--- The earlier BIS wins that would make an award a repeat, described, or nil when it is fine.
---@param entry table shaped like Gargul's awards: itemID, awardedTo, Rolls, winningRollType, OS, timestamp
---@return table[]|nil wins, string|nil slot
function Gargul:Repeat(entry)
	local wins, slot = Core.BisSlots.Repeat(self:History(), entry, self.SlotOf, siteWins())
	if wins then
		describe(wins)
	end
	return wins, slot
end

--- Which slots someone can still roll BIS on.
---@param name string
---@return table ActionResult { open, used, hasRecord }
function Gargul:Status(name)
	local wins = Core.BisSlots.Wins(self:History(), self.SlotOf, siteWins())
	local status = Core.BisSlots.Status(wins[Core.BisSlots.NameKey(name)])
	status.hasRecord = siteWins() ~= nil
	return Result.success(status)
end

--- Checks the current roll-off's BIS rolls.
---@return table ActionResult { itemId, link, slot, bisRolls, unknownWins, flags }
function Gargul:Check()
	local rollOff, history = self:RollOff(), self:History()
	if not (rollOff and history) then
		return Result.error("NO_ROLL_OFF", "Gargul has no roll-off to check", "Start one in Gargul")
	end
	local check = Core.BisSlots.Check({
		history = history,
		itemId = rollOff.itemID,
		rolls = rollOff.Rolls,
		slotOf = self.SlotOf,
		site = siteWins(),
	})
	check.itemId, check.link = rollOff.itemID, rollOff.itemLink
	for _, flag in ipairs(check.flags) do
		describe(flag.wins)
	end
	return Result.success(check, string.format("%d BIS rolls, %d flagged", check.bisRolls, #check.flags))
end

--- Whether this player should hear about someone's flagged roll: whoever awards the item, the
--- raid's leader and assistants, and the person who rolled.
---@param player string
---@return boolean
function Gargul:Concerns(player)
	if self:StartedByMe() or ns.Context:LeadsOrAssists() then
		return true
	end
	-- Gargul's own full name for this player, spelled as it spells rollers.
	local gargul = addon()
	local me = gargul and type(gargul.User) == "table" and gargul.User.fqn
	return Core.BisSlots.SamePerson(me, player)
end

--- Puts a line in the middle of the screen, where raid warnings show, for this player only.
---@param text string
function Gargul:Notice(text)
	local add, frame, colors =
		rawget(_G, "RaidNotice_AddMessage"), rawget(_G, "RaidWarningFrame"), rawget(_G, "ChatTypeInfo")
	if add and frame and colors and colors.RAID_WARNING then
		add(frame, text, colors.RAID_WARNING)
	end
	local play, kit = rawget(_G, "PlaySound"), rawget(_G, "SOUNDKIT")
	if play and kit and kit.RAID_WARNING then
		play(kit.RAID_WARNING)
	end
end

--- Forgets who was flagged when the rolls are a new item's: Gargul may reuse the table, emptied.
function Gargul:Follow(rolls)
	if rolls ~= self.rolls or type(rolls) ~= "table" or #rolls == 0 then
		self.rolls, self.flagged = rolls, {}
	end
end

function Gargul:OnStarted()
	local rollOff = self:RollOff()
	self:Follow(rollOff and rollOff.Rolls)
	if not (rollOff and self:StartedByMe()) then
		return
	end
	if ns.db.profile.bisEnforce and not siteWins() then
		if not self.warnedRecord then
			self.warnedRecord = true
			ns.Executor:Notify("bis-no-record", Result.success({}))
		end
	else
		self.warnedRecord = false
	end
	if not self.warnedRange and not Core.BisSlots.TracksBis(rollOff.SupportedRolls) then
		self.warnedRange = true
		ns.Executor:Notify("bis-range-missing", Result.success({}))
	end
end

function Gargul:OnRoll()
	local rollOff = self:RollOff()
	self:Follow(rollOff and rollOff.Rolls)
	local result = ns.Executor:Execute("bis-check")
	if not result.success then
		ns.Debug("bis-check: " .. tostring(result.error and result.error.code))
		return
	end
	local check = result.data
	if check.unknownWins > 0 then
		ns.Debug(string.format("bis-check: %d BIS wins with an unknown slot", check.unknownWins))
	end
	for _, flag in ipairs(check.flags) do
		if not self.flagged[flag.player] then
			self.flagged[flag.player] = true
			local replies = ns.db.profile.bisEnforce and self:StartedByMe()
			local data = { player = flag.player, slot = check.slot, wins = flag.wins, link = check.link, replied = replies }
			if replies then
				data.rolls = Core.BisSlots.OtherRolls(rollOff.SupportedRolls)
				ns.Executor:Notify("bis-reply", Result.success(data))
			end
			if ns.db.profile.bisAlert and self:Concerns(flag.player) then
				ns.Executor:Notify("bis-flag", Result.success(data))
			end
		end
	end
end

--- When rolling ends, the person awarding gets the names again: the winner is picked now.
function Gargul:OnStopped()
	if not (ns.db.profile.bisAlert and self:StartedByMe()) then
		return
	end
	local result = ns.Executor:Execute("bis-check")
	if result.success and result.data.bisRolls > 0 and (#result.data.flags > 0 or result.data.slot == nil) then
		ns.Executor:Notify("bis-summary", result)
	end
end

--- An award was made: says so when it is a repeat BIS win.
function Gargul:OnAwarded(entry)
	if type(entry) ~= "table" or type(entry.timestamp) ~= "number" then
		return
	end
	if math.abs(time() - entry.timestamp) > NEW_AWARD_SECONDS or not ns.db.profile.bisAlert then
		return
	end
	-- Whoever chose "Award anyway" was just asked.
	if ns.GargulLoot:TakeAllowed(entry) then
		return
	end
	local wins, slot = self:Repeat(entry)
	if wins and self:Concerns(entry.awardedTo) then
		ns.Executor:Notify(
			"bis-repeat",
			Result.success({
				player = entry.awardedTo,
				slot = slot,
				wins = wins,
				link = entry.itemLink,
				itemId = entry.itemID,
			})
		)
	end
end

--- Starts following Gargul's roll-offs and awards. Called once at login, after Gargul has loaded
--- (OptionalDeps).
function Gargul:Initialize()
	local gargul = addon()
	local events = gargul and gargul.Events
	if type(events) ~= "table" or type(events.register) ~= "function" then
		return
	end
	local function on(event, handler)
		local ok, err = pcall(events.register, events, "Vintage." .. event, event, function(_, ...)
			if not (ns.db.profile.bisAlert or ns.db.profile.bisEnforce) then
				return
			end
			-- Gargul swallows its listeners' errors, so report them here.
			local ran, failure = pcall(handler, self, ...)
			if not ran then
				geterrorhandler()("Vintage: " .. event .. " failed: " .. tostring(failure))
			end
		end)
		if not ok then
			ns.Debug("Gargul " .. event .. ": " .. tostring(err))
		end
	end
	on("GL.ROLLOFF_STARTED", self.OnStarted)
	on("GL.ROLLOFF_ROLL_ACCEPTED", self.OnRoll)
	on("GL.ROLLOFF_STOPPED", self.OnStopped)
	on("GL.ITEM_AWARDED", self.OnAwarded)
end

return Gargul
