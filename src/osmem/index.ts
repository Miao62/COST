import type {Lab} from '../core/types'
import {withContext} from './context'
import {pageLab} from './PageWorkbench'
import {allocationLab} from './AllocationWorkbench'
import {indexLab} from './IndexWorkbench'
import {mapLab,fitLab} from './MemoryMap'
import {tableLab,structureLab} from './Translation'
import {demandLab,localLab,thrashLab,kernelLab} from './VmLab'
import {localityLab} from './Locality'
import {raidLab} from './RaidWorkbench'
import {driveLab,ringLab} from './DiskMedia'
import {seekLab} from './SeekPlot'
import {dmaLab,streamLab,buffersLab} from './IoLab'
import {deviceLab,readLab} from './DeviceLab'
import {fileLab,recordLab,directoryLab,permissionLab} from './FileLab'
import {volumeLab} from './VolumeLab'
import {durabilityLab} from './DurabilityLab'
import {stableLab} from './StableLab'
import {magneticLab} from './media/MagneticLab'
import {platterLab} from './media/PlatterLab'
import {arrayLab} from './media/ArrayLab'

export const labs:Lab[]=[
  mapLab,fitLab,tableLab,structureLab,
  demandLab,pageLab,localLab,localityLab,thrashLab,kernelLab,
  fileLab,recordLab,directoryLab,permissionLab,
  volumeLab,allocationLab,indexLab,durabilityLab,
  driveLab,seekLab,ringLab,raidLab,stableLab,
  deviceLab,dmaLab,streamLab,buffersLab,readLab,
  magneticLab,platterLab,arrayLab,
].map(withContext)
