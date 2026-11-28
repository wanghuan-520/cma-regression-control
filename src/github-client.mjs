export class GitHubClient {
  constructor({ transport, owner, repo }) {
    this.transport = transport;
    this.base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  }

  getIssue(number) {
    return this.transport.request(`${this.base}/issues/${number}`);
  }

  listClosedIssuesUpdatedSince(since) {
    const query = new URLSearchParams({
      state: "closed",
      sort: "updated",
      direction: "asc",
      since
    });
    return this.#listPages(`${this.base}/issues?${query}`);
  }

  listIssueEvents(number) {
    return this.#listPages(`${this.base}/issues/${number}/events`);
  }

  listIssueComments(number) {
    return this.#listPages(`${this.base}/issues/${number}/comments`);
  }

  createIssueComment(number, body) {
    return this.transport.request(`${this.base}/issues/${number}/comments`, {
      method: "POST",
      body: { body }
    });
  }

  updateIssueComment(commentId, body) {
    return this.transport.request(`${this.base}/issues/comments/${commentId}`, {
      method: "PATCH",
      body: { body }
    });
  }

  reopenIssue(number) {
    return this.transport.request(`${this.base}/issues/${number}`, {
      method: "PATCH",
      body: { state: "open" }
    });
  }

  async #listPages(path) {
    const items = [];
    for (let page = 1; page <= 10; page += 1) {
      const separator = path.includes("?") ? "&" : "?";
      const batch = await this.transport.request(`${path}${separator}per_page=100&page=${page}`);
      if (!Array.isArray(batch)) {
        throw new Error(`GitHub list response for ${path} was not an array`);
      }
      items.push(...batch);
      if (batch.length < 100) break;
    }
    return items;
  }
}
