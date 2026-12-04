import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "@/lib/prisma";
import { seedDefaultNotes } from "@/lib/onboard";

export const auth = betterAuth({
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  emailAndPassword: {
    enabled: true,
  },
  // 新用户注册瞬间，为其落库默认笔记（欢迎笔记 + 语法速查），时间取注册时间
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          try {
            await seedDefaultNotes(user.id, new Date(user.createdAt));
          } catch (e) {
            // 创建失败不抛错，保证注册流程不被影响
            console.error("[onboard] 创建默认笔记失败:", e);
          }
        },
      },
    },
  },
  session: {
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60, // 5分钟，避免跨标签页缓存不一致
    },
  },
  trustedOrigins: [
    "http://localhost:3000",
    "http://localhost:3001",
    "http://localhost:3002",
    // 生产环境: 通过环境变量动态注入
    process.env.BETTER_AUTH_URL ?? "",
  ].filter(Boolean),
});
