export const registrationMethodLabels = {
  linuxdo: "Linux DO 注册",
  direct: "直接注册",
  admin: "管理员创建",
  builtin: "系统内置",
  unknown: "来源未知",
} as const;

export type RegistrationMethod = keyof typeof registrationMethodLabels;
