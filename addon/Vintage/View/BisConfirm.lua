--------------------------------------------------------------------------------
-- Vintage View: "award it with BIS anyway?"
-- In the middle of the screen when whoever runs the loot is about to give someone a
-- second BIS win for a slot. Cancel, Escape, or closing it leaves the item unawarded;
-- only pressing Award anyway goes on. The decision stays theirs.
--------------------------------------------------------------------------------

local ADDON_NAME, ns = ...

local L = LibStub("AceLocale-3.0"):GetLocale(ADDON_NAME)

local BisConfirm = {}
ns.BisConfirm = BisConfirm

local FRAME_NAME = "VintageBisConfirm"
local WIDTH, HEIGHT = 440, 200
local MARGIN = 16
local GAP = 12
local BUTTON_WIDTH, BUTTON_HEIGHT = 140, 28
-- Gargul's Award button may sit under the new one: a press this soon is a double-click.
BisConfirm.CONFIRM_DELAY = 0.5

local function FenUI()
	return rawget(_G, "FenUI")
end

local function line(parent, font, token)
	local fs = parent:CreateFontString(nil, "OVERLAY")
	fs:SetFontObject(FenUI():GetFont(font))
	fs:SetJustifyH("CENTER")
	fs:SetWordWrap(true)
	fs:SetTextColor(FenUI():GetColor(token))
	return fs
end

--- Builds the window on first use. Returns nil when FenUI did not load.
---@return table|nil frame
function BisConfirm:Create()
	if self.frame then
		return self.frame
	end
	local F = FenUI()
	if not (F and F.CreatePanel) then
		return nil
	end
	ns.Theme:Ensure()
	local frame = F:CreatePanel(UIParent, {
		name = FRAME_NAME,
		title = L["Already used BIS"],
		width = WIDTH,
		height = HEIGHT,
		theme = ns.Theme.DEFAULT,
		closable = true,
		movable = true,
		background = "surfacePanel",
	})
	-- Above Gargul's windows.
	frame:SetFrameStrata("FULLSCREEN_DIALOG")
	frame:SetPoint("CENTER", UIParent, "CENTER", 0, 120)
	frame:Hide()
	frame:HookScript("OnHide", function()
		self:Decide(false)
	end)
	local special = rawget(_G, "UISpecialFrames")
	if special then
		special[#special + 1] = FRAME_NAME
	end

	local inner = CreateFrame("Frame", nil, frame:GetSafeZone())
	inner:SetPoint("TOPLEFT", MARGIN, 0)
	inner:SetPoint("BOTTOMRIGHT", -MARGIN, MARGIN)

	self.headline = line(inner, "fontHeading", "feedbackError")
	self.headline:SetPoint("TOPLEFT")
	self.headline:SetPoint("TOPRIGHT")
	self.won = line(inner, "fontBody", "textDefault")
	self.won:SetPoint("TOPLEFT", self.headline, "BOTTOMLEFT", 0, -GAP)
	self.won:SetPoint("TOPRIGHT", self.headline, "BOTTOMRIGHT", 0, -GAP)
	self.question = line(inner, "fontBody", "textDefault")
	self.question:SetPoint("TOPLEFT", self.won, "BOTTOMLEFT", 0, -GAP)
	self.question:SetPoint("TOPRIGHT", self.won, "BOTTOMRIGHT", 0, -GAP)

	self.cancel = F:CreateButton(inner, {
		text = L["Cancel"],
		width = BUTTON_WIDTH,
		height = BUTTON_HEIGHT,
		variant = "primary",
		onClick = function()
			self:Decide(false)
		end,
	})
	self.cancel:SetPoint("BOTTOMRIGHT", inner, "BOTTOM", -GAP / 2, 0)
	self.award = F:CreateButton(inner, {
		text = L["Award anyway"],
		width = BUTTON_WIDTH,
		height = BUTTON_HEIGHT,
		onClick = function()
			self:Decide(true)
		end,
	})
	self.award:SetPoint("BOTTOMLEFT", inner, "BOTTOM", GAP / 2, 0)
	self.frame = frame
	return frame
end

--- Asks about a held award.
---@param data table { player, slot, wins, link, itemId }
function BisConfirm:Ask(data)
	local slot = ns.BisAlert.SLOT_NAMES[data.slot] or data.slot
	local headline = string.format(L["%s already used BIS for %s"], data.player, slot)
	ns.Gargul:Notice(headline)
	if not self:Create() then
		-- Without a window to ask in, the award goes on: the choice was made in Gargul.
		ns.Vintage:Print(headline)
		ns.Executor:Execute("bis-award-answer", { confirm = true })
		return
	end
	self.headline:SetText(headline)
	self.won:SetText(string.format(L["Won: %s"], ns.BisAlert.WinsText(data.wins)))
	self.question:SetText(
		string.format(L["Award %s to %s with BIS anyway?"], ns.BisAlert.ItemText(data.link, data.itemId), data.player)
	)
	self.asking, self.askedAt = true, GetTime()
	self.frame:Show()
end

--- Answers the question, once.
---@param confirm boolean
function BisConfirm:Decide(confirm)
	if not self.asking or (confirm and GetTime() - self.askedAt < BisConfirm.CONFIRM_DELAY) then
		return
	end
	self.asking = false
	self.frame:Hide()
	local result = ns.Executor:Execute("bis-award-answer", { confirm = confirm })
	if confirm and not result.success then
		ns.Vintage:PrintResult(result)
	end
end

---@return boolean
function BisConfirm:IsShown()
	return self.frame ~= nil and self.frame:IsShown() == true
end

--- Starts listening. Called once at login.
function BisConfirm:Initialize()
	ns.Executor:Subscribe(function(name, result)
		if name == "bis-award-held" then
			self:Ask(result.data)
		elseif name == "bis-award-dropped" and self.asking then
			self.asking = false
			self.frame:Hide()
		end
	end)
end

return BisConfirm
