// For agents that run somewhere else (n8n, Zapier, Make, a cron job, your
// own code) and report each run to the dashboard via the ingest URL shown on
// the agent's page. The dashboard can't start these itself.
export default {
  type: 'external',
  label: 'External (reports its own runs)',
  description: 'The agent runs on its own schedule elsewhere and sends each result to this dashboard. Copy its report URL from the agent page.',
  configFields: [],
  async run() {
    throw new Error('This agent runs outside the dashboard. Send its results to the report URL shown on the agent page.');
  },
};
