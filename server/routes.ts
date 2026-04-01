import type { Express } from "express";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { storage } from "./storage";
import { insertUserSchema, insertProjectSchema, insertTaskSchema, insertDiscussionSchema } from "@shared/schema";
import { z } from "zod";
import session from "express-session";
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";

// Extend session data
declare module "express-session" {
  interface SessionData {
    passport?: {
      user?: string;
    };
  }
}

const loginSchema = z.object({
  email: z.string().min(1),
  password: z.string().min(1),
});

const registerSchema = z.object({
  username: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(1),
  confirmPassword: z.string().min(1),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ["confirmPassword"],
});

export async function registerRoutes(app: Express): Promise<Server> {
  // Session configuration
  app.use(session({
    secret: process.env.SESSION_SECRET || "synergy-sphere-secret",
    resave: false,
    saveUninitialized: false,
    cookie: { 
      secure: false, // Set to true in production with HTTPS
      maxAge: 24 * 60 * 60 * 1000 // 24 hours
    }
  }));

  // Passport configuration
  app.use(passport.initialize());
  app.use(passport.session());

  passport.use(new LocalStrategy({
    usernameField: 'email',
    passwordField: 'password'
  }, async (email, password, done) => {
    try {
      const user = await storage.validatePassword(email, password);
      if (user) {
        return done(null, user);
      } else {
        return done(null, false, { message: 'Invalid email or password' });
      }
    } catch (error) {
      return done(error);
    }
  }));

  passport.serializeUser((user: any, done) => {
    done(null, user.id);
  });

  passport.deserializeUser(async (id: string, done) => {
    try {
      const user = await storage.getUser(Number(id));
      done(null, user);
    } catch (error) {
      done(error as Error);
    }
  });

  // Middleware to check authentication
  const requireAuth = (req: any, res: any, next: any) => {
    if (req.isAuthenticated()) {
      return next();
    }
    res.status(401).json({ message: "Authentication required" });
  };

  // Auth routes
  app.post("/api/register", async (req, res) => {
    try {
      const data = registerSchema.parse(req.body);
      
      // Check if user already exists
      const existingUser = await storage.getUserByEmail(data.email);
      if (existingUser) {
        return res.status(400).json({ message: "User already exists" });
      }

      const { confirmPassword, ...userData } = data;
      const user = await storage.createUser(userData);
      
      req.login(user, (err) => {
        if (err) {
          return res.status(500).json({ message: "Login failed after registration" });
        }
        res.json({ id: user.id, email: user.email, fullName: user.username, username: user.username });
      });
    } catch (error) {
      console.error("Registration error:", error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation failed", errors: error.errors });
      }
      res.status(500).json({ message: "Registration failed" });
    }
  });

  app.post("/api/login", (req, res, next) => {
    try {
      const data = loginSchema.parse(req.body);
      
      passport.authenticate("local", (err: any, user: any, info: any) => {
        if (err) {
          return res.status(500).json({ message: "Login failed" });
        }
        if (!user) {
          return res.status(401).json({ message: info?.message || "Invalid credentials" });
        }
        
        req.login(user, (err) => {
          if (err) {
            return res.status(500).json({ message: "Login failed" });
          }
          res.json({ id: user.id, email: user.email, fullName: user.username, username: user.username });
        });
      })(req, res, next);
    } catch (error) {
      console.error("Login error:", error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation failed", errors: error.errors });
      }
      res.status(500).json({ message: "Login failed" });
    }
  });

  app.post("/api/logout", (req, res) => {
    req.logout((err) => {
      if (err) {
        return res.status(500).json({ message: "Logout failed" });
      }
      res.json({ message: "Logged out successfully" });
    });
  });

  app.get("/api/me", requireAuth, async (req, res) => {
    try {
      const user = req.user as any;
      const projects = await storage.getProjectsByUserId(user.id);
      
      // Determine if user only has stakeholder role across all projects
      let isStakeholderOnly = true;
      if (projects.length === 0) {
         isStakeholderOnly = false; // Default to false if no projects
      } else {
         for (const proj of projects) {
            if ((proj as any).role !== "stakeholder") {
               isStakeholderOnly = false;
               break;
            }
         }
      }
      
      res.json({ 
        id: user.id, 
        email: user.email, 
        fullName: user.fullName, 
        username: user.username,
        isStakeholderOnly
      });
    } catch (error) {
       res.status(500).json({ message: "Failed to fetch user data" });
    }
  });

  // Project routes
  app.get("/api/projects", requireAuth, async (req, res) => {
    try {
      const user = req.user as any;
      const projects = await storage.getProjectsByUserId(Number(user.id));
      res.json(projects);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch projects" });
    }
  });

  app.get("/api/projects/:id", requireAuth, async (req, res) => {
    try {
      const user = req.user as any;
      const project = await storage.getProjectById(Number(req.params.id), Number(user.id));
      if (!project) {
        return res.status(404).json({ message: "Project not found" });
      }
      res.json(project);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch project" });
    }
  });

  app.post("/api/projects", requireAuth, async (req, res) => {
    try {
      const user = req.user as any;
      const data = insertProjectSchema.parse({ ...req.body });
      const project = await storage.createProject(data, Number(user.id));
      res.json(project);
      
      // Broadcast to WebSocket clients
      broadcastToProject(project.id, {
        type: "PROJECT_CREATED",
        data: project
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation failed", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to create project" });
    }
  });

  app.get("/api/projects/:id/members", requireAuth, async (req, res) => {
    try {
      const members = await storage.getProjectMembers(Number(req.params.id));
      res.json(members);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch project members" });
    }
  });

  app.post("/api/projects/:id/members", requireAuth, async (req, res) => {
    try {
      const { userId, role } = req.body;
      await storage.addProjectMember(Number(req.params.id), Number(userId), role);
      res.json({ message: "Member added successfully" });
    } catch (error) {
      res.status(500).json({ message: "Failed to add member" });
    }
  });

  app.put("/api/projects/:id/members/:userId", requireAuth, async (req, res) => {
    try {
      const { role } = req.body;
      await storage.updateProjectMemberRole(Number(req.params.id), Number(req.params.userId), role);
      res.json({ message: "Role updated successfully" });
    } catch (error) {
      res.status(500).json({ message: "Failed to update role" });
    }
  });

  // Task routes
  app.get("/api/projects/:projectId/tasks", requireAuth, async (req, res) => {
    try {
      const tasks = await storage.getTasksByProjectId(Number(req.params.projectId));
      res.json(tasks);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch tasks" });
    }
  });

  app.get("/api/tasks/:id", requireAuth, async (req, res) => {
    try {
      const task = await storage.getTaskById(Number(req.params.id));
      if (!task) {
        return res.status(404).json({ message: "Task not found" });
      }
      res.json(task);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch task" });
    }
  });

  app.post("/api/tasks", requireAuth, async (req, res) => {
    try {
      const data = insertTaskSchema.parse(req.body);
      const task = await storage.createTask(data);
      res.json(task);
      
      // Broadcast to WebSocket clients
      broadcastToProject(data.projectId, {
        type: "TASK_CREATED",
        data: task
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation failed", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to create task" });
    }
  });

  app.patch("/api/tasks/:id", requireAuth, async (req, res) => {
    try {
      const updates = req.body;
      const task = await storage.updateTask(Number(req.params.id), updates);
      if (!task) {
        return res.status(404).json({ message: "Task not found" });
      }
      res.json(task);
      
      // Broadcast to WebSocket clients
      broadcastToProject(task.projectId, {
        type: "TASK_UPDATED",
        data: task
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to update task" });
    }
  });

  app.delete("/api/tasks/:id", requireAuth, async (req, res) => {
    try {
      const task = await storage.getTaskById(Number(req.params.id));
      if (!task) {
        return res.status(404).json({ message: "Task not found" });
      }
      
      const deleted = await storage.deleteTask(Number(req.params.id));
      if (deleted) {
        res.json({ message: "Task deleted successfully" });
        
        // Broadcast to WebSocket clients
        broadcastToProject(task.projectId, {
          type: "TASK_DELETED",
          data: { id: req.params.id }
        });
      } else {
        res.status(500).json({ message: "Failed to delete task" });
      }
    } catch (error) {
      res.status(500).json({ message: "Failed to delete task" });
    }
  });

  // Discussions routes
  app.get("/api/projects/:projectId/discussions", requireAuth, async (req, res) => {
    try {
      const channel = req.query.channel as string | undefined;
      const discussions = await storage.getProjectDiscussions(Number(req.params.projectId), channel);
      res.json(discussions);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch discussions" });
    }
  });

  app.post("/api/projects/:projectId/discussions", requireAuth, async (req, res) => {
    try {
      const user = req.user as any;
      const payload = {
         title: req.body.title || "",
         content: req.body.content,
         channel: req.body.channel || "global",
         projectId: Number(req.params.projectId),
         userId: Number(user.id)
      };
      const data = insertDiscussionSchema.parse(payload);
      const discussion = await storage.createDiscussion(data);
      res.json(discussion);
      
      broadcastToProject(req.params.projectId, {
        type: "MESSAGE_CREATED",
        data: {
          id: discussion.id,
          content: discussion.content,
          projectId: discussion.projectId,
          userId: discussion.userId,
          channel: discussion.channel,
          createdAt: discussion.createdAt,
          user: { id: user.id, username: user.username, fullName: user.fullName }
        }
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation failed", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to create discussion" });
    }
  });

  // Task comments routes
  app.get("/api/tasks/:taskId/comments", requireAuth, async (req, res) => {
    try {
      const comments = await storage.getTaskComments(Number(req.params.taskId));
      res.json(comments);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch comments" });
    }
  });

  app.post("/api/tasks/:taskId/comments", requireAuth, async (req, res) => {
    try {
      const user = req.user as any;
      const task = await storage.getTaskById(Number(req.params.taskId));
      if (!task) return res.status(404).json({ message: "Task not found" });

      const data = insertDiscussionSchema.parse({
        content: req.body.content,
        channel: "task_comment",
        projectId: task.projectId,
        taskId: task.id,
        userId: Number(user.id)
      });
      const comment = await storage.createDiscussion(data);
      res.json(comment);
      
      broadcastToProject(task.projectId, {
          type: "COMMENT_ADDED",
          data: { taskId: req.params.taskId, comment }
        });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Validation failed", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to create comment" });
    }
  });

  app.post("/api/team/credentials", requireAuth, async (req, res) => {
    try {
       // Validate manager creating the credential has access to the project
       const { email, username, fullName, password, projectId, role } = req.body;
       
       // Verify project exists
       const user = req.user as any;
       const project = await storage.getProjectById(Number(projectId), Number(user.id));
       if (!project) {
          return res.status(403).json({ message: "Not authorized to add members to this project" });
       }

       // Check if user already exists
       let newUserId;
       const existingUser = await storage.getUserByEmail(email) || await storage.getUserByUsername(username);
       if (existingUser) {
          newUserId = existingUser.id;
       } else {
          // Create the user
          const newUser = await storage.createUser({ email, username, password });
          newUserId = newUser.id;
       }

       // Add project member
       await storage.addProjectMember(Number(projectId), Number(newUserId), role);
       
       res.json({ message: "Credential and project membership created successfully" });
    } catch (error) {
       res.status(500).json({ message: "Failed to create credential" });
    }
  });

  // User routes for team functionality
  app.get("/api/users", requireAuth, async (req, res) => {
    try {
      const currentUser = req.user as any;
      // Get all projects for current user
      const userProjects = await storage.getProjectsByUserId(Number(currentUser.id));
      
      // Determine if they are a manager in any project
      const isManager = userProjects.some((p: any) => p.role === "manager");
      
      let users;
      if (isManager) {
        users = await storage.getAllUsers();
      } else {
        // Only return users who share projects
        const projectIds = userProjects.map((p: any) => p.id);
        const scopedMembers = new Map();
        
        for (const pid of projectIds) {
          const members = await storage.getProjectMembers(pid);
          for (const m of members) {
             scopedMembers.set(m.userId, m.user);
          }
        }
        users = Array.from(scopedMembers.values());
      }
      
      res.json(users);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch users" });
    }
  });

  app.get("/api/user/tasks", requireAuth, async (req, res) => {
    try {
      const user = req.user as any;
      const tasks = await storage.getUserTasks(user.id);
      res.json(tasks);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch user tasks" });
    }
  });

  app.get("/api/users/search", requireAuth, async (req, res) => {
    try {
      const { q } = req.query;
      if (!q || typeof q !== 'string') {
        return res.status(400).json({ message: "Search query required" });
      }
      const users = await storage.searchUsers(q);
      res.json(users);
    } catch (error) {
      res.status(500).json({ message: "Failed to search users" });
    }
  });

  // WebSocket server
  const httpServer = createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  
  const projectConnections = new Map<string, Set<WebSocket>>();

  wss.on('connection', (ws) => {
    ws.on('message', (message) => {
      try {
        const data = JSON.parse(message.toString());
        
        if (data.type === 'JOIN_PROJECT') {
          const projectId = data.projectId.toString();
          if (!projectConnections.has(projectId)) {
            projectConnections.set(projectId, new Set());
          }
          projectConnections.get(projectId)!.add(ws);
          
          ws.on('close', () => {
            projectConnections.get(projectId)?.delete(ws);
            if (projectConnections.get(projectId)?.size === 0) {
              projectConnections.delete(projectId);
            }
          });
        }
      } catch (error) {
        console.error('WebSocket message error:', error);
      }
    });
  });

  function broadcastToProject(projectId: string | number, message: any) {
    const connections = projectConnections.get(projectId.toString());
    if (connections) {
      connections.forEach(ws => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(message));
        }
      });
    }
  }

  return httpServer;
}
