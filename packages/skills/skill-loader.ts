/**
 * SkillLoader — DSH harness integration point (now delegates to SkillOrchestrator).
 *
 * This module has been migrated to use the new SkillOrchestrator system
 * for context-aware, lazy-loading skill activation.
 *
 * For the full skill catalog and advanced routing, see: skill-registry.ts
 */

export * from "./skill-registry";

// Re-export commonly used types for backward compatibility
export {
  SkillLoader,
  SkillOrchestrator,
  type SkillName,
  type SkillEntry,
  SkillNotFoundError,
  
  // New types
  CompanyArchetype,
  JourneyStage,
  ActivationStrategy,
  SkillCapability,
} from "./skill-registry";
