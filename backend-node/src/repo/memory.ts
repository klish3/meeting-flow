// In-memory repositories (Python: app/repo/memory.py).
// Every read/write method takes firmId FIRST: tenant scoping is structural, not remembered.
// A MongoDB implementation would slot in behind the same method signatures.
// The one exception is UserRepo.getByToken: authentication happens before we know the firm.
import type { AuditEvent, Client, Firm, Meeting, Seed, User } from "../models";

const clone = <T>(v: T): T => structuredClone(v);

export class FirmRepo {
  private firms = new Map<string, Firm>();
  load(seed: Seed) {
    this.firms = new Map(seed.firms.map((f) => [f.id, clone(f)]));
  }
  get(firmId: string): Firm | undefined {
    return this.firms.get(firmId);
  }
}

export class UserRepo {
  private users: User[] = [];
  load(seed: Seed) {
    this.users = clone(seed.users);
  }
  /** Unscoped by design: resolves a bearer token to a user (and therefore a firm). */
  getByToken(token: string): User | undefined {
    return this.users.find((u) => u.token === token);
  }
  get(firmId: string, userId: string): User | undefined {
    return this.users.find((u) => u.firm_id === firmId && u.id === userId);
  }
}

export class ClientRepo {
  private clients: Client[] = [];
  load(seed: Seed) {
    this.clients = clone(seed.clients);
  }
  get(firmId: string, clientId: string): Client | undefined {
    return this.clients.find((c) => c.firm_id === firmId && c.id === clientId);
  }
  list(firmId: string): Client[] {
    return this.clients.filter((c) => c.firm_id === firmId);
  }
}

export class MeetingRepo {
  private byFirm = new Map<string, Meeting[]>();
  reset() {
    this.byFirm.clear();
  }
  add(firmId: string, meeting: Meeting): void {
    if (meeting.firm_id !== firmId) throw new Error("firm mismatch");
    const list = this.byFirm.get(firmId) ?? [];
    list.push(meeting);
    this.byFirm.set(firmId, list);
  }
  get(firmId: string, meetingId: string): Meeting | undefined {
    return this.byFirm.get(firmId)?.find((m) => m.id === meetingId);
  }
  /** Insertion order (oldest first). */
  list(firmId: string): Meeting[] {
    return [...(this.byFirm.get(firmId) ?? [])];
  }
  save(firmId: string, meeting: Meeting): void {
    const list = this.byFirm.get(firmId) ?? [];
    const i = list.findIndex((m) => m.id === meeting.id);
    if (i < 0) throw new Error("meeting not found");
    list[i] = meeting;
  }
}

export class AuditRepo {
  private byFirm = new Map<string, AuditEvent[]>();
  reset() {
    this.byFirm.clear();
  }
  append(firmId: string, event: AuditEvent): void {
    if (event.firm_id !== firmId) throw new Error("firm mismatch");
    const list = this.byFirm.get(firmId) ?? [];
    list.push(event);
    this.byFirm.set(firmId, list);
  }
  last(firmId: string): AuditEvent | undefined {
    return this.byFirm.get(firmId)?.at(-1);
  }
  list(firmId: string): AuditEvent[] {
    return [...(this.byFirm.get(firmId) ?? [])];
  }
  listForMeeting(firmId: string, meetingId: string): AuditEvent[] {
    return this.list(firmId).filter((e) => e.meeting_id === meetingId);
  }
  /** Test hook: direct access to stored events, used to simulate tampering. */
  _raw(firmId: string): AuditEvent[] {
    return this.byFirm.get(firmId) ?? [];
  }
}

export class Repos {
  readonly firms = new FirmRepo();
  readonly users = new UserRepo();
  readonly clients = new ClientRepo();
  readonly meetings = new MeetingRepo();
  readonly audit = new AuditRepo();

  constructor(private readonly seed: Seed) {
    this.reset();
  }

  reset(): void {
    this.firms.load(this.seed);
    this.users.load(this.seed);
    this.clients.load(this.seed);
    this.meetings.reset();
    this.audit.reset();
  }
}
