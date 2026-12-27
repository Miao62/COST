import {byId,defaults,domain} from '../../core/catalog'
import {load} from '../../core/session'

/** The illustrated examples have their own position. They never serialize answers
 * to the lab history, even when an illustration is opened over an unfinished exercise. */
export const validLesson=(x:unknown):x is string=>typeof x==='string'&&Object.hasOwn(byId,x)
export function conceptRoute(){
 const value=location.hash.match(/^#\/idea\/([^/]+)$/)?.[1]
 return validLesson(value)?value:''
}
export type Place=typeof defaults&{id:string}
export function initialConcept():Place{
 const last=load<Partial<Place>|null>('ideas',null)
 const id=conceptRoute()||(validLesson(last?.id)?last.id:defaults.joint)
 const place={...defaults,id}
 for(const section of ['joint','co','os'] as const){
   const saved=last?.[section]
   if(validLesson(saved)&&domain(saved)===section)place[section]=saved
 }
 return {...place,[domain(id)]:id}
}
export function conceptURL(id:string){
 return '#/idea/'+id
}
