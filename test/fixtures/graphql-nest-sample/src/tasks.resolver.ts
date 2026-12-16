import { Resolver, Query } from '@nestjs/graphql';

@Resolver()
export class TasksResolver {
  @Query()
  tasks() { return []; }
}
