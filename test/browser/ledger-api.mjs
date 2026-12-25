// 与浏览器测试中的空账簿共用同一个成员，避免首次同步和后台轮询落到真实接口。
const member = {
  id: '44444444-4444-4444-8444-444444444444',
  name: '我', sortOrder: 0, archived: false, transactionCount: 0,
}

export const ledgerResponses = {
  '/api/members': { members: [member], primaryMemberId: member.id },
  '/api/game-duels': { incoming: [], outgoing: [], active: [], history: [], scoreboard: [], draws: 0 },
  '/api/themes/catalog': { catalogVersion: 'test', fetchedAt: '2026-12-01T00:00:00Z', source: 'builtin', themes: [] },
  '/api/subscriptions': {
    today: '2026-12-15', subscriptions: [],
    summary: {
      activeCount: 0, trialCount: 0, pausedCount: 0, cancelledCount: 0,
      monthlyTotalCents: 0, annualTotalCents: 0, trialMonthlyCents: 0,
      upcomingCount: 0, upcoming7dCents: 0, upcoming30dCents: 0,
      cycleBreakdown: [], ownerBreakdown: [],
    },
  },
}
