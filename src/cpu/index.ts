import type { Lab } from '../core/types'
import { withContext } from './context'
import { pipelineLab } from './pipelineLab'
import { encodingLab, decodeLab } from './encodeLabs'
import { signalLab } from './SignalBoard'
import { fsmLab, microLab, multiLab, repairLab } from './multiLab'
import { costLab, singleLab, segmentationLab } from './timingLabs'
import { rtlLab, busLab } from './RTLBoard'
import { clockLab, fieldLab, routeLab } from './ControlBoards'
import { capacityLab, addressLab, byteLab, stackLab } from './MemoryBoards'
import { compilerLab } from './CompilerBoard'
import { designLab, prefixLab } from './DesignBoards'
import { tourLab } from './TourBoard'
import { adderLab } from './arithmetic/AdderBoard'
import { shiftLab } from './arithmetic/ShiftBoard'
import { carryLab } from './arithmetic/CarryBoard'
import { ttlLab } from './arithmetic/TTLBoard'

export const labs: Lab[] = [pipelineLab, encodingLab, decodeLab, signalLab, multiLab, fsmLab, microLab, repairLab,
  costLab, singleLab, segmentationLab, rtlLab, busLab, clockLab, fieldLab, routeLab,
  capacityLab, addressLab, byteLab, stackLab, compilerLab, designLab, prefixLab, tourLab,
  adderLab, shiftLab, carryLab, ttlLab].map(withContext)
