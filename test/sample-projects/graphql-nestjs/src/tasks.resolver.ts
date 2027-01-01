import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';

@Resolver()
export class TasksResolver {
  @Query()
  tasks(@Args('status') status?: string, @Args('limit') limit?: number) {
    return [];
  }

  @Query()
  task(@Args('id') id: string) {
    return null;
  }

  @Mutation()
  createTask(@Args('title') title: string) {
    return null;
  }

  @Mutation()
  completeTask(@Args('id') id: string) {
    return null;
  }
}
