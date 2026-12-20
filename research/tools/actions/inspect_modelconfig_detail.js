(() => {
  const mc = modelConfig;
  return JSON.stringify({
    minGroupSize: mc.minGroupSize,
    maxGroupSize: mc.maxGroupSize,
    intervalExtraMembers: mc.intervalExtraMembers,
    messageMaxTextLength: mc.messageMaxTextLength,
    budgetList: mc.budgetList,
    enums: mc.enums,
    selectedEvents: mc.selectedEvents.map(e => ({ id: e.id, n: e.n, ed: e.ed, eb: e.eb, y: e.y, mb: e.mb, theme: e.theme ? { keys: Object.keys(e.theme), primary: e.theme.primary || e.theme.color || e.theme.bg || null } : null })),
    urls: mc.urls,
    otp: mc.otp,
    inviteLater: mc.inviteLater,
    isFeatureAllowExcludingOrganizerEnabled: mc.isFeatureAllowExcludingOrganizerEnabled
  });
})()
