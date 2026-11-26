import { describe, expect, it } from "vitest";
import {
  getStudentRegistrationStepDecision,
  validateStudentRegistration,
  type StudentRegistrationValues,
} from "./registration-validation";

const NOW = new Date("2026-11-23T12:00:00Z");
const base: StudentRegistrationValues = {
  fullName: "محمد أحمد علي",
  birthDate: "2012-04-15",
  phoneError: null,
  inSchool: false,
  schoolStage: null,
  schoolGrade: "",
  password: "",
  confirmPassword: "",
  email: "",
};

describe("student registration with a Google account", () => {
  it("needs no password or email: the school step is the last one out of school", () => {
    const values = { ...base, googleAccount: true };
    expect(getStudentRegistrationStepDecision("school", values, NOW)).toEqual({ nextStep: null, error: null });
    expect(validateStudentRegistration(values, NOW)).toBeNull();
  });

  it("ends at the grade step in school", () => {
    const values = { ...base, googleAccount: true, inSchool: true, schoolStage: "middle" as const, schoolGrade: "الأول المتوسط" };
    expect(getStudentRegistrationStepDecision("school", values, NOW).nextStep).toBe("level");
    expect(getStudentRegistrationStepDecision("grade", values, NOW)).toEqual({ nextStep: null, error: null });
    expect(validateStudentRegistration(values, NOW)).toBeNull();
  });

  it("keeps the password step for everyone else", () => {
    expect(getStudentRegistrationStepDecision("school", base, NOW).nextStep).toBe("password");
    expect(validateStudentRegistration(base, NOW)?.field).toBe("password");
  });
});
