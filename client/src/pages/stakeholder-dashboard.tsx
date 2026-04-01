import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/auth-context";
import { useState } from "react";
import { ProjectCard } from "@/components/project-card";
import { FolderKanban, Activity, BarChart3, PieChart } from "lucide-react";
import { motion } from "framer-motion";

const container = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.07 } },
};
const item = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.35 } },
};

export function StakeholderDashboard() {
  const { user } = useAuth();

  const { data: projects, isLoading } = useQuery({
    queryKey: ["/projects/"],
    enabled: !!user,
  });

  const projectList = (projects as any[]) || [];
  
  // Filter projects where user is a stakeholder
  const stakeholderProjects = projectList.filter(
    (p) => p.user_role === "stakeholder" || p.user_role === "manager"
  );

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={item} className="flex items-center justify-between bg-gradient-to-r from-violet-900/40 to-indigo-900/40 border border-indigo-500/20 p-6 rounded-3xl">
        <div>
          <h1 className="text-3xl font-black text-foreground mb-1 tracking-tight flex items-center gap-3">
             <BarChart3 className="w-8 h-8 text-indigo-400" /> Stakeholder Overview
          </h1>
          <p className="text-sm text-indigo-300/80 font-medium">
            High-level metrics and tracking across {stakeholderProjects.length} active engagements.
          </p>
        </div>
      </motion.div>

      {/* Global Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
         <motion.div variants={item} className="bg-card border border-border rounded-2xl p-5 shadow-sm">
            <div className="flex justify-between items-start mb-4">
              <div className="w-10 h-10 bg-indigo-500/10 rounded-xl flex items-center justify-center">
                 <FolderKanban className="w-5 h-5 text-indigo-500" />
              </div>
            </div>
            <h3 className="text-3xl font-black text-foreground">{stakeholderProjects.length}</h3>
            <p className="text-xs text-muted-foreground font-bold uppercase tracking-wider mt-1">Portfolio Projects</p>
         </motion.div>
         <motion.div variants={item} className="bg-card border border-border rounded-2xl p-5 shadow-sm">
            <div className="flex justify-between items-start mb-4">
              <div className="w-10 h-10 bg-emerald-500/10 rounded-xl flex items-center justify-center">
                 <Activity className="w-5 h-5 text-emerald-500" />
              </div>
            </div>
            <h3 className="text-3xl font-black text-foreground">Healthy</h3>
            <p className="text-xs text-muted-foreground font-bold uppercase tracking-wider mt-1">Overall Status</p>
         </motion.div>
         <motion.div variants={item} className="bg-card border border-border rounded-2xl p-5 shadow-sm">
            <div className="flex justify-between items-start mb-4">
              <div className="w-10 h-10 bg-amber-500/10 rounded-xl flex items-center justify-center">
                 <PieChart className="w-5 h-5 text-amber-500" />
              </div>
            </div>
            <h3 className="text-3xl font-black text-foreground">Active</h3>
            <p className="text-xs text-muted-foreground font-bold uppercase tracking-wider mt-1">Engagement Level</p>
         </motion.div>
      </div>

      <motion.div variants={item} className="mt-8">
        <h2 className="text-lg font-bold text-foreground mb-4">Your Monitored Projects</h2>
        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-32 bg-card border border-border rounded-2xl animate-pulse" />
            ))}
          </div>
        ) : stakeholderProjects.length === 0 ? (
          <div className="text-center py-16 bg-card border border-border rounded-2xl">
            <FolderKanban className="w-12 h-12 mx-auto mb-4 text-muted-foreground opacity-50" />
            <h3 className="text-lg font-bold text-foreground mb-1">No engagements found</h3>
            <p className="text-muted-foreground text-sm">You haven't been assigned to any projects as a Stakeholder yet.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {stakeholderProjects.map((project: any) => (
              <motion.div key={project.id} variants={item}>
                <ProjectCard project={project} />
              </motion.div>
            ))}
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
