import type {
  AllocationLpModel,
  AllocationLpProblemSpec,
  ContractValidationResult,
  McdaWsmModel,
  PortfolioMipProblemSpec,
  ProblemSpec,
} from "@/lib/or/contracts";
declare const allocation: AllocationLpProblemSpec;
declare const result: ContractValidationResult<ProblemSpec>;

const acceptedAsProblemSpec: ProblemSpec = allocation;
void acceptedAsProblemSpec;

// @ts-expect-error a family-specific model cannot be assigned to another family
const wrongFamily: PortfolioMipProblemSpec = allocation;
void wrongFamily;

// @ts-expect-error MCDA criteria do not exist on the allocation LP model
const wrongModelShape: McdaWsmModel = allocation.model;
void wrongModelShape;

if (result.success) {
  if (result.data.family === "allocation_lp") {
    const model: AllocationLpModel = result.data.model;
    const variableId: string = model.variables[0]!.id;
    void variableId;
    // @ts-expect-error narrowed LP models cannot expose MCDA criteria
    result.data.model.criteria;
  } else if (result.data.family === "mcda_wsm") {
    const criterionId: string = result.data.model.criteria[0]!.id;
    void criterionId;
  }
}
