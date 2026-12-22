/*
 * Ghost Job Detector — storage layer over chrome.storage.local.
 * Everything stays on your machine; nothing is sent anywhere.
 *
 * Keys:
 *   job:<site>:<id>   -> job record
 *   fp:<fingerprint>  -> [job keys] that share the same company + normalized title
 *   co:<company>      -> [job keys] at the same normalized company
 *   setting:<name>    -> settings: collapsed (panel state), preferences (see normalizeSettings in core.js)
 */
(function (root) {
  'use strict';

  const area = () => chrome.storage.local;
  const jk = (key) => `job:${key}`;

  const Store = {
    async getJob(key) {
      const r = await area().get(jk(key));
      return r[jk(key)] || null;
    },

    /** Returns { key: job } for the keys that exist. */
    async getJobs(keys) {
      if (!keys.length) return {};
      const r = await area().get(keys.map(jk));
      const out = {};
      for (const k of keys) if (r[jk(k)]) out[k] = r[jk(k)];
      return out;
    },

    async saveJob(job) {
      await area().set({ [jk(job.key)]: job });
    },

    /**
     * Save a sighting without undoing a status change made while it was being scored
     * (an "I applied" click, or an edit in the popup).
     */
    async saveSighting(job) {
      const latest = await this.getJob(job.key);
      if (latest) {
        for (const k of ['status', 'appliedAt', 'statusChangedAt']) if (k in latest) job[k] = latest[k];
      }
      await this.saveJob(job);
      return job;
    },

    async updateJob(key, patch) {
      const job = await this.getJob(key);
      if (!job) return null;
      Object.assign(job, patch);
      await this.saveJob(job);
      return job;
    },

    async allJobs() {
      const r = await area().get(null);
      return Object.keys(r)
        .filter((k) => k.startsWith('job:'))
        .map((k) => r[k]);
    },

    async addToIndex(fp, key) {
      const k = `fp:${fp}`;
      const r = await area().get(k);
      const list = r[k] || [];
      if (!list.includes(key)) {
        list.push(key);
        await area().set({ [k]: list });
      }
    },

    async getJobsByFingerprint(fp) {
      const k = `fp:${fp}`;
      const r = await area().get(k);
      return Object.values(await this.getJobs(r[k] || []));
    },

    async addToCompanyIndex(company, key) {
      const k = `co:${company}`;
      const r = await area().get(k);
      const list = r[k] || [];
      if (!list.includes(key)) {
        list.push(key);
        await area().set({ [k]: list });
      }
    },

    async getJobsByCompany(company) {
      const k = `co:${company}`;
      const r = await area().get(k);
      return Object.values(await this.getJobs(r[k] || []));
    },

    async getSetting(name, fallback) {
      const k = `setting:${name}`;
      const r = await area().get(k);
      return k in r ? r[k] : fallback;
    },

    async setSetting(name, value) {
      await area().set({ [`setting:${name}`]: value });
    },

    async clearAll() {
      await area().clear();
    },
  };

  root.GJDStore = Store;
})(globalThis);
