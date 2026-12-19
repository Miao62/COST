import {courseContext} from './context'
import type { Lab } from '../core/types'
import { scheduleLab, policyLab, admissionLab } from './scheduling'
import { raceLab, locksLab, pvLab, pairLab } from './sync'
import { graphLab, protocolLab } from './resourceLabs'
import { tapeLab, bankLab, detectorLab } from './bankLabs'
import { classicLab, monitorLab } from './classicLabs'
import { diagnosticLab } from './diagnosis'
import {processLab,forkLab} from './processLabs'
import {ipcLab} from './ipcLab'
import {readLab,architectureLab,bootLab} from './structureLabs'
import {serviceLab,mappingLab,parallelLab} from './threadLabs'
import {hazardsLab} from './trapLab'
import {predictionLab} from './predictionLab'
import {advancedLab} from './advanced'
export const labs:Lab[] = [
  readLab,architectureLab,bootLab,
  processLab,forkLab,ipcLab,
  serviceLab,mappingLab,parallelLab,hazardsLab,
  scheduleLab,policyLab,predictionLab,admissionLab,advancedLab,
  raceLab,locksLab,pvLab,classicLab,monitorLab,pairLab,
  graphLab,protocolLab,tapeLab,bankLab,detectorLab,
  diagnosticLab
].map(courseContext)
