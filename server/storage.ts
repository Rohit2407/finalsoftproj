import { 
  users, 
  projects, 
  projectMembers, 
  tasks, 
  taskAssignees,
  discussions,
  type User, 
  type InsertUser,
  type Project,
  type InsertProject,
  type Task,
  type InsertTask,
  type Discussion,
  type InsertDiscussion
} from "@shared/schema";
import { db } from "./db";
import { eq, and, desc, asc, sql } from "drizzle-orm";
import bcrypt from "bcrypt";

export interface IStorage {
  // User operations
  getUser(id: number): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  validatePassword(email: string, password: string): Promise<User | null>;

  // Project operations
  getProjectsByUserId(userId: number): Promise<(Project & { memberCount: number; taskCount: number; completedTaskCount: number })[]>;
  getProjectById(id: number, userId: number): Promise<Project | undefined>;
  createProject(project: InsertProject, ownerId: number): Promise<Project>;
  addProjectMember(projectId: number, userId: number, role?: string): Promise<void>;
  updateProjectMemberRole(projectId: number, userId: number, role: string): Promise<void>;
  getProjectMembers(projectId: number): Promise<(typeof projectMembers.$inferSelect & { user: User })[]>;

  // Task operations
  getTasksByProjectId(projectId: number): Promise<(Task & { assignees: User[] })[]>;
  getTaskById(id: number): Promise<(Task & { assignees: User[] }) | undefined>;
  createTask(task: InsertTask): Promise<Task>;
  updateTask(id: number, updates: Partial<InsertTask>): Promise<Task | undefined>;
  deleteTask(id: number): Promise<boolean>;

  // Task assignees
  assignTask(taskId: number, userId: number): Promise<void>;

  // Discussions & Comments (Messages table)
  getTaskComments(taskId: number): Promise<(Discussion & { user: User })[]>;
  getProjectDiscussions(projectId: number, channel?: string): Promise<(Discussion & { user: User })[]>;
  createDiscussion(discussion: InsertDiscussion): Promise<Discussion>;
  
  // Additional user operations
  getAllUsers(): Promise<User[]>;
  getUserTasks(userId: number): Promise<(Task & { assignees: User[]; project: Project })[]>;
  searchUsers(query: string): Promise<User[]>;
}

export class DatabaseStorage implements IStorage {
  async getUser(id: number): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user || undefined;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user || undefined;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user || undefined;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const hashedPassword = await bcrypt.hash(insertUser.password, 10);
    const [user] = await db
      .insert(users)
      .values({ ...insertUser, password: hashedPassword } as any)
      .returning();
    return user;
  }

  async validatePassword(email: string, password: string): Promise<User | null> {
    const user = await this.getUserByEmail(email) || await this.getUserByUsername(email);
    if (!user) return null;
    
    const isValid = await bcrypt.compare(password, user.password);
    return isValid ? user : null;
  }

  async getProjectsByUserId(userId: number): Promise<(Project & { memberCount: number; taskCount: number; completedTaskCount: number })[]> {
    const userProjects = await db
      .select({
        id: projects.id,
        name: projects.name,
        description: projects.description,
        companyId: projects.companyId,
        createdAt: projects.createdAt,
      })
      .from(projects)
      .leftJoin(projectMembers, eq(projects.id, projectMembers.projectId))
      .where(eq(projectMembers.userId, userId));

    const projectsWithCounts = await Promise.all(
      userProjects.map(async (project) => {
        const [memberCount] = await db.select({ count: sql<number>`count(*)` }).from(projectMembers).where(eq(projectMembers.projectId, project.id));
        const [taskCount] = await db.select({ count: sql<number>`count(*)` }).from(tasks).where(eq(tasks.projectId, project.id));
        const [completedTaskCount] = await db.select({ count: sql<number>`count(*)` }).from(tasks).where(and(eq(tasks.projectId, project.id), eq(tasks.status, "done")));
        return {
          ...project,
          memberCount: Number(memberCount?.count || 0),
          taskCount: Number(taskCount?.count || 0),
          completedTaskCount: Number(completedTaskCount?.count || 0),
        };
      })
    );
    return projectsWithCounts;
  }

  async getProjectById(id: number, userId: number): Promise<(Project & { role?: string | null }) | undefined> {
    const [project] = await db
      .select({
        id: projects.id,
        name: projects.name,
        description: projects.description,
        companyId: projects.companyId,
        createdAt: projects.createdAt,
        role: projectMembers.role,
      })
      .from(projects)
      .leftJoin(projectMembers, eq(projects.id, projectMembers.projectId))
      .where(and(eq(projects.id, id), eq(projectMembers.userId, userId)));
    return project || undefined;
  }

  async createProject(project: InsertProject, ownerId: number): Promise<Project> {
    const [newProject] = await db.insert(projects).values(project).returning();
    await db.insert(projectMembers).values({ projectId: newProject.id, userId: ownerId, role: "manager" });
    return newProject;
  }

  async addProjectMember(projectId: number, userId: number, role = "employee"): Promise<void> {
    await db.insert(projectMembers).values({ projectId, userId, role });
  }

  async updateProjectMemberRole(projectId: number, userId: number, role: string): Promise<void> {
    await db.update(projectMembers).set({ role }).where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
  }

  async getProjectMembers(projectId: number): Promise<(typeof projectMembers.$inferSelect & { user: User })[]> {
    const members = await db
      .select({
        id: projectMembers.id,
        projectId: projectMembers.projectId,
        userId: projectMembers.userId,
        role: projectMembers.role,
        joinedAt: projectMembers.joinedAt,
        user: {
          id: users.id,
          username: users.username,
          email: users.email,
          password: users.password,
          accountType: users.accountType,
          companyId: users.companyId,
          isCompanyAdmin: users.isCompanyAdmin,
          needsPasswordChange: users.needsPasswordChange,
        }
      })
      .from(projectMembers)
      .leftJoin(users, eq(projectMembers.userId, users.id))
      .where(eq(projectMembers.projectId, projectId));
    return members.map(member => ({ ...member, user: member.user! }));
  }

  async getTasksByProjectId(projectId: number): Promise<(Task & { assignees: User[] })[]> {
    const projectTasks = await db.select().from(tasks).where(eq(tasks.projectId, projectId)).orderBy(asc(tasks.createdAt));
    return Promise.all(projectTasks.map(async (task) => {
      const assignees = await db.select({ user: users }).from(taskAssignees).innerJoin(users, eq(taskAssignees.userId, users.id)).where(eq(taskAssignees.taskId, task.id));
      return { ...task, assignees: assignees.map(a => a.user) };
    }));
  }

  async getTaskById(id: number): Promise<(Task & { assignees: User[] }) | undefined> {
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id));
    if (!task) return undefined;
    const assignees = await db.select({ user: users }).from(taskAssignees).innerJoin(users, eq(taskAssignees.userId, users.id)).where(eq(taskAssignees.taskId, task.id));
    return { ...task, assignees: assignees.map(a => a.user) };
  }

  async createTask(task: InsertTask): Promise<Task> {
    const [newTask] = await db.insert(tasks).values(task).returning();
    return newTask;
  }

  async updateTask(id: number, updates: Partial<InsertTask>): Promise<Task | undefined> {
    const [updatedTask] = await db.update(tasks).set(updates).where(eq(tasks.id, id)).returning();
    return updatedTask || undefined;
  }

  async deleteTask(id: number): Promise<boolean> {
    const result = await db.delete(tasks).where(eq(tasks.id, id));
    return (result.rowCount || 0) > 0;
  }

  async assignTask(taskId: number, userId: number): Promise<void> {
    await db.insert(taskAssignees).values({ taskId, userId });
  }

  async getTaskComments(taskId: number): Promise<(Discussion & { user: User })[]> {
    const comments = await db
      .select({
        id: discussions.id,
        projectId: discussions.projectId,
        taskId: discussions.taskId,
        userId: discussions.userId,
        content: discussions.content,
        channel: discussions.channel,
        createdAt: discussions.createdAt,
        user: {
          id: users.id,
          username: users.username,
          email: users.email,
          password: users.password,
          accountType: users.accountType,
          companyId: users.companyId,
          isCompanyAdmin: users.isCompanyAdmin,
          needsPasswordChange: users.needsPasswordChange,
        }
      })
      .from(discussions)
      .leftJoin(users, eq(discussions.userId, users.id))
      .where(eq(discussions.taskId, taskId));
      
    return comments as any;
  }

  async getProjectDiscussions(projectId: number, channel?: string): Promise<(Discussion & { user: User })[]> {
    const filters = [eq(discussions.projectId, projectId)];
    if (channel) filters.push(eq(discussions.channel, channel));
    
    const projectDiscussions = await db
      .select({
        id: discussions.id,
        projectId: discussions.projectId,
        taskId: discussions.taskId,
        userId: discussions.userId,
        content: discussions.content,
        channel: discussions.channel,
        createdAt: discussions.createdAt,
        user: {
          id: users.id,
          username: users.username,
          email: users.email,
          password: users.password,
          accountType: users.accountType,
          companyId: users.companyId,
          isCompanyAdmin: users.isCompanyAdmin,
          needsPasswordChange: users.needsPasswordChange,
        }
      })
      .from(discussions)
      .leftJoin(users, eq(discussions.userId, users.id))
      .where(and(...filters))
      .orderBy(asc(discussions.createdAt));

    return projectDiscussions as any;
  }

  async createDiscussion(discussion: InsertDiscussion): Promise<Discussion> {
    const [newDiscussion] = await db.insert(discussions).values(discussion).returning();
    return newDiscussion;
  }

  async getAllUsers(): Promise<User[]> {
    return await db.select().from(users).orderBy(asc(users.username));
  }

  async getUserTasks(userId: number): Promise<(Task & { assignees: User[]; project: Project })[]> {
    const userTasks = await db
      .select({
        id: tasks.id,
        title: tasks.title,
        description: tasks.description,
        projectId: tasks.projectId,
        parentId: tasks.parentId,
        status: tasks.status,
        priority: tasks.priority,
        deadline: tasks.deadline,
        createdAt: tasks.createdAt,
        project: {
          id: projects.id,
          name: projects.name,
          description: projects.description,
          companyId: projects.companyId,
          createdAt: projects.createdAt,
        }
      })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .innerJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId)))
      .innerJoin(taskAssignees, and(eq(taskAssignees.taskId, tasks.id), eq(taskAssignees.userId, userId)))
      .orderBy(desc(tasks.createdAt));

    return Promise.all(userTasks.map(async (task) => {
       const assignees = await db.select({ user: users }).from(taskAssignees).innerJoin(users, eq(taskAssignees.userId, users.id)).where(eq(taskAssignees.taskId, task.id));
       return { ...task, assignees: assignees.map(a => a.user), project: task.project! };
    }));
  }

  async searchUsers(query: string): Promise<User[]> {
    return await db
      .select()
      .from(users)
      .where(sql`
        ${users.username} ILIKE ${`%${query}%`} OR 
        ${users.email} ILIKE ${`%${query}%`}
      `)
      .limit(10)
      .orderBy(asc(users.username));
  }
}

export const storage = new DatabaseStorage();
