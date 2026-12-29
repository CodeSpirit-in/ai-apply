import { JwtService } from '@nestjs/jwt';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { AuthService } from '../src/auth/auth.service';
import { parseDurationToSeconds } from '../src/common/security';
import type { PrismaService } from '../src/prisma/prisma.module';

describe('AuthService', () => {
  const createMockPrisma = () => {
    const users: Array<Record<string, unknown>> = [];
    const refreshTokens: Array<Record<string, unknown>> = [];
    const tx = {
      user: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const user = {
            id: 'user-uuid-1',
            email: data.email,
            passwordHash: data.passwordHash,
            role: data.role ?? 'USER',
            authProvider: data.authProvider ?? 'LOCAL',
            displayName: data.displayName ?? null,
            avatarUrl: data.avatarUrl ?? null,
            isActive: true,
            createdAt: new Date(),
            settings: { automationMode: 'APPROVAL', aiProvider: 'mock', preferences: null },
          };
          users.push(user);
          return user;
        }),
      },
    };
    return {
      user: {
        findUnique: jest.fn(async ({ where }: { where: { email?: string; id?: string } }) =>
          users.find((u) => (where.email ? u.email === where.email : u.id === where.id)) ?? null,
        ),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const u = users.find((item) => item.id === where.id);
          if (u) Object.assign(u, data);
          return u;
        }),
      },
      subscription: {
        findFirst: jest.fn(async () => null),
      },
      refreshToken: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const token = { id: `rt-${refreshTokens.length + 1}`, revokedAt: null, ...data };
          refreshTokens.push(token);
          return token;
        }),
        findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
          const rt = refreshTokens.find((r) => r.tokenHash === where.tokenHash);
          if (!rt) return null;
          return { ...rt, user: users[0] };
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const rt = refreshTokens.find((r) => r.id === where.id);
          if (rt) Object.assign(rt, data);
          return rt;
        }),
        updateMany: jest.fn(async ({ where, data }: { where: { id?: string; userId?: string; revokedAt?: null }; data: Record<string, unknown> }) => {
          let count = 0;
          for (const rt of refreshTokens) {
            if (where.id && rt.id !== where.id) continue;
            if (where.userId && rt.userId !== where.userId) continue;
            if (where.revokedAt === null && rt.revokedAt !== null) continue;
            Object.assign(rt, data);
            count += 1;
          }
          return { count };
        }),
      },
      $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaService;
  };

  it('registers a new user, hashes password, and prevents duplicate email', async () => {
    const prisma = createMockPrisma();
    const jwt = new JwtService();
    const service = new AuthService(prisma, jwt);

    const res = await service.register({ email: 'Test@Example.com', password: 'Password123!' });
    expect(res.user.email).toBe('test@example.com');
    expect(res.accessToken).toBeTruthy();
    expect(res.refreshToken).toBeTruthy();

    await expect(
      service.register({ email: 'test@example.com', password: 'Password123!' }),
    ).rejects.toThrow(ConflictException);
  });

  it('logs in valid user, rejects invalid password, and rotates refresh token', async () => {
    const prisma = createMockPrisma();
    const jwt = new JwtService();
    const service = new AuthService(prisma, jwt);

    const reg = await service.register({ email: 'jane@example.com', password: 'StrongPassword1!' });
    const storedUser = await (prisma.user.findUnique as jest.Mock)({ where: { email: 'jane@example.com' } });
    expect(await bcrypt.compare('StrongPassword1!', storedUser.passwordHash)).toBe(true);

    const loginRes = await service.login({ email: 'jane@example.com', password: 'StrongPassword1!' });
    expect(loginRes.accessToken).toBeTruthy();

    await expect(
      service.login({ email: 'jane@example.com', password: 'WrongPassword!' }),
    ).rejects.toThrow(UnauthorizedException);

    const rotated = await service.refresh(reg.refreshToken);
    expect(rotated.refreshToken).not.toBe(reg.refreshToken);
  }, 20000);

  it('defaults to 30d access JWT and 90d refresh TTL and parses custom durations', async () => {
    const prevAccess = process.env.JWT_ACCESS_TTL;
    const prevRefresh = process.env.JWT_REFRESH_TTL;
    delete process.env.JWT_ACCESS_TTL;
    delete process.env.JWT_REFRESH_TTL;
    try {
      expect(parseDurationToSeconds(undefined, 2592000)).toBe(2592000);
      expect(parseDurationToSeconds('30d', 60)).toBe(30 * 86400);
      expect(parseDurationToSeconds('90d', 60)).toBe(90 * 86400);
      expect(parseDurationToSeconds('3mo', 60)).toBe(90 * 86400);
      expect(parseDurationToSeconds('15m', 60)).toBe(900);
      expect(parseDurationToSeconds('invalid', 1234)).toBe(1234);

      const prisma = createMockPrisma();
      const jwt = new JwtService();
      const service = new AuthService(prisma, jwt);
      const before = Date.now();
      const reg = await service.register({ email: 'ttl@example.com', password: 'StrongPassword1!' });

      const payload = JSON.parse(Buffer.from(reg.accessToken.split('.')[1], 'base64url').toString('utf8')) as {
        iat: number;
        exp: number;
      };
      expect(payload.exp - payload.iat).toBe(30 * 86400);

      const createCall = (prisma.refreshToken.create as jest.Mock).mock.calls[0][0] as {
        data: { expiresAt: Date };
      };
      const days = (createCall.data.expiresAt.getTime() - before) / (86400 * 1000);
      expect(days).toBeGreaterThan(89.9);
      expect(days).toBeLessThan(90.1);
    } finally {
      if (prevAccess !== undefined) process.env.JWT_ACCESS_TTL = prevAccess;
      if (prevRefresh !== undefined) process.env.JWT_REFRESH_TTL = prevRefresh;
    }
  });

  it('mints an independent extension session that rotates without revoking the web session', async () => {
    const prisma = createMockPrisma();
    const jwt = new JwtService();
    const service = new AuthService(prisma, jwt);

    const web = await service.register({ email: 'sync@example.com', password: 'StrongPassword1!' });
    const ext = await service.issueExtensionSession(web.user.id);
    expect(ext.refreshToken).not.toBe(web.refreshToken);

    const extRotated = await service.refresh(ext.refreshToken);
    expect(extRotated.refreshToken).not.toBe(ext.refreshToken);

    // Rotating the extension's refresh token must NOT invalidate or trigger reuse on the web token.
    const webRotated = await service.refresh(web.refreshToken);
    expect(webRotated.refreshToken).not.toBe(web.refreshToken);
  });
});
