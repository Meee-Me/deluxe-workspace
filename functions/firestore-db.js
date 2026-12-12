// Deluxe Workspace's data in Firestore (the Admin SDK's Firestore instance is passed in, so this file imports nothing).
//   projects/{name}                       { name, owner, repo, prod_branch, token_hash, created_at }   (the name is the key, so names are unique)
//   projects/{name}/deployments/{id}      { id, branch, sha, status, manifest, log, rules, created_at }
//   projects/{name}/blobs/{hash}          {}     (which files this project has uploaded)
//   aliases/{label}                       { label, project, deployment_id }   (what the router reads: hostname label -> deployment)
// Only single-field queries are used, so no composite indexes are needed.
const ALREADY_EXISTS = 6;

export class FirestoreDb {
  constructor(db) {
    this.db = db;
    this.projects = db.collection('projects');
    this.aliases = db.collection('aliases');
  }

  deployments(name) { return this.projects.doc(name).collection('deployments'); }
  blobs(name) { return this.projects.doc(name).collection('blobs'); }

  async getProject(name) {
    const s = await this.projects.doc(name).get();
    return s.exists ? s.data() : null;
  }

  async projectByToken(hash) {
    const q = await this.projects.where('token_hash', '==', hash).limit(1).get();
    return q.empty ? null : q.docs[0].data();
  }

  async projectsByOwner(owner) {
    const q = await this.projects.where('owner', '==', owner).get();
    return q.docs.map((d) => d.data()).sort((a, b) => b.created_at - a.created_at);
  }

  // false when the name is taken: create() fails atomically if the document exists.
  async createProject(project) {
    try { await this.projects.doc(project.name).create(project); return true; } catch (e) { if (e.code === ALREADY_EXISTS) return false; throw e; }
  }

  setToken(name, token_hash) { return this.projects.doc(name).update({ token_hash }); }

  async deleteProject(name) {
    for (const a of (await this.aliases.where('project', '==', name).get()).docs) await a.ref.delete();
    await this.db.recursiveDelete(this.projects.doc(name));
  }

  addDeployment(name, d) { return this.deployments(name).doc(d.id).set(d); }
  async getDeployment(name, id) { const s = await this.deployments(name).doc(id).get(); return s.exists ? s.data() : null; }
  updateDeployment(name, id, patch) { return this.deployments(name).doc(id).update(patch); }
  async listDeployments(name, limit) { return (await this.deployments(name).orderBy('created_at', 'desc').limit(limit).get()).docs.map((d) => d.data()); }

  async getAlias(label) { const s = await this.aliases.doc(label).get(); return s.exists ? s.data() : null; }
  setAlias(label, project, deployment_id) { return this.aliases.doc(label).set({ label, project, deployment_id }); }

  // shortcut: lists every uploaded hash of the project; use getAll on the wanted hashes if a project grows past ~100k files.
  async blobHashes(name) { return new Set((await this.blobs(name).listDocuments()).map((r) => r.id)); }
  addBlob(name, hash) { return this.blobs(name).doc(hash).set({}); }
}
